import Big from 'big.js';
import {z} from 'zod';
import {AlpacaOrderType, OrderSide, TradingPair, type OneMinuteBatchedCandle} from '@typedtrader/exchange';
import {fetchMomentumBars} from '../portfolio-momentum/fetchMomentumBars.js';
import {DEFAULT_MOMENTUM_CONFIG} from '../portfolio-momentum/momentumPortfolio.js';
import {planRebalance, rankLatest, type Holding, type RebalancePlan} from '../portfolio-momentum/momentumRebalance.js';
import {MarketType} from '../strategy/MarketType.js';
import {Strategy} from '../strategy/Strategy.js';
import type {StrategyTrigger, TriggerContext} from '../strategy/StrategyTrigger.js';
import type {OrderAdvice} from '../trader/index.js';
import {SP500_TICKERS} from '../util/sp500Tickers.js';

/** Least fraction of the target the settled cash must cover before any buy is sent. */
const MIN_BUY_SCALE = 0.9;

const ONE_HOUR_IN_MS = 60 * 60 * 1000;

export const MomentumPortfolioSchema = z
  .object({
    /**
     * How many average ranges below the price a holding's protective floor rests, or `0` for none.
     *
     * A floor is re-armed only when the rebalance trades that name, because replacing a resting stop
     * is what cancelling its pair's orders does. A holding whose drift stayed under
     * {@link MIN_TRADE_FRACTION} keeps the floor it was given, so the step up a rebalance would have
     * earned it does not happen. `simulateMomentumPortfolio` re-arms every holding and so reports a
     * slightly different strategy; `replayIntervalStrategy` reproduces what is described here.
     *
     * Replayed over 2022-03 to 2026-12, `2` took the fall from 37.8% to 24.0% and the return from
     * 170.1% to 93.7%: the index's own risk, at more than the index's return. That is the trade this
     * default is choosing, and it is an expensive one, so measure a change to it with
     * `runMomentumReplay` rather than reasoning about it.
     */
    atrMultiple: z.number().nonnegative().default(2),
    /**
     * Reports the orders it would place and places nothing. On by default, because the first
     * rebalance sells everything the account holds that is not in the ranking, and that is not a
     * thing to find out afterwards. Turn it off with `/strategyConfig` once the plan looks right.
     */
    dryRun: z.boolean().default(true),
    /**
     * How often the clock asks whether the formation window has rolled over. Hourly rather than
     * monthly: a tick that finds the window already traded does nothing, so a month missed while
     * the process was down is picked up by the next tick instead of being skipped entirely.
     */
    intervalMs: z.number().int().positive().default(ONE_HOUR_IN_MS),
    /** Largest number of orders one rebalance may place before it refuses and reports instead. */
    maxOrders: z.number().int().positive().default(60),
    /**
     * Names to hold. The measured edge sits near the head of the ranking and has faded by about
     * rank thirty, where the portfolio tracks the index instead.
     */
    topN: z.number().int().positive().default(20),
  })
  .strict();

export type MomentumPortfolioConfig = z.input<typeof MomentumPortfolioSchema>;
type Settings = z.output<typeof MomentumPortfolioSchema>;

/** The formation window a moment belongs to, which is what the strategy's state records. */
export function windowKey(atMillis: number): string {
  return new Date(atMillis).toISOString().slice(0, 7);
}

/**
 * Holds the S&P 500's strongest names by 12-1 momentum, equal weighted, rebalanced monthly.
 *
 * Interval-driven rather than candle-driven: the decision is about a whole universe at once, so
 * there is no single pair whose candles could carry it.
 */
export class MomentumPortfolioStrategy extends Strategy {
  static override NAME = '@typedtrader/strategy-momentum-portfolio';
  static override marketTypes: readonly MarketType[] = [MarketType.BULLISH];
  static schema = MomentumPortfolioSchema;

  readonly #settings: Settings;

  constructor(config: Settings) {
    super({config, state: {lastWindow: null}});
    this.#settings = config;
  }

  override get trigger(): StrategyTrigger {
    return {intervalMs: this.#settings.intervalMs, kind: 'interval'};
  }

  override async onTrigger(context: TriggerContext): Promise<void> {
    const {api, broker, now} = context;
    if (!api) {
      this.onMessage?.('This portfolio needs an Alpaca account: its ranking is read from Alpaca bars.');
      return;
    }

    const atMillis = now();
    const window = windowKey(atMillis);
    if (this.#lastWindow() === window) {
      /*
       * The month is done, so the only work left is arming the floors the rebalance earned. They
       * cannot go out with it: a stop has to be sized to a position, and a position is not final
       * until the market orders that built it have filled.
       */
      await this.#armFloors(api, broker);
      return;
    }

    const config = {
      ...DEFAULT_MOMENTUM_CONFIG,
      exit:
        this.#settings.atrMultiple > 0
          ? ({atrMultiple: this.#settings.atrMultiple, kind: 'atrFloor', reArm: true} as const)
          : ({kind: 'none'} as const),
      topN: this.#settings.topN,
    };
    const {bySymbol, days} = await fetchMomentumBars(api, SP500_TICKERS, config, atMillis);
    const target = rankLatest(bySymbol, days, config);
    const prices = new Map(
      [...bySymbol.entries()]
        .map(([symbol, series]) => [symbol, series.at(-1)?.close] as const)
        .filter((entry): entry is readonly [string, number] => entry[1] !== undefined)
        .map(([symbol, close]) => [symbol, new Big(close)])
    );

    const positions = await api.getPositions();
    const holdings: Holding[] = positions.map(position => ({
      price: new Big(position.current_price ?? position.avg_entry_price),
      size: new Big(position.qty).abs(),
      symbol: position.symbol,
    }));
    const equity = new Big((await api.getAccount()).equity);
    const plan = planRebalance({config, equity, holdings, prices, target});

    if (plan.refusal) {
      this.onMessage?.(`Momentum rebalance refused: ${plan.refusal}`);
      return;
    }
    if (plan.orders.length > this.#settings.maxOrders) {
      this.onMessage?.(
        `Momentum rebalance refused: ${plan.orders.length} orders exceeds the cap of ${this.#settings.maxOrders}.`
      );
      return;
    }

    /*
     * A plan from an earlier tick can still be working: a market order sent while the venue is shut
     * sits there until the open. Cancelling and resending it every hour would churn all night and
     * give up its place in the queue each time, so a plan whose names are already in flight waits.
     *
     * Only market orders count. A protective floor rests by design, and reading one as work in
     * progress would stop the portfolio rebalancing for as long as it is held.
     */
    const inFlight = await api.getOrders({
      status: 'open',
      symbols: [...new Set(plan.orders.map(order => order.symbol))].join(','),
    });
    if (inFlight.some(order => order.type === AlpacaOrderType.MARKET)) {
      return;
    }

    const header = [
      `**Momentum rebalance ${window}**${this.#settings.dryRun ? ' (dry run, nothing placed)' : ''}`,
      '',
      `Equity ${equity.toFixed(2)}, ${plan.target.length} names, ${plan.perName.toFixed(2)} each.`,
    ];

    if (this.#settings.dryRun) {
      this.onMessage?.(
        [
          ...header,
          ...plan.orders.map(
            order =>
              `${order.kind === 'sell' ? 'SELL' : 'BUY '} ${order.symbol} ${order.size.round(4, Big.roundDown).toFixed()} (${order.reason})`
          ),
          '',
          'Turn `dryRun` off with /strategyConfig to place these.',
        ].join('\n')
      );
      return;
    }

    const placed = await this.#place(broker, api, plan, prices);
    const complete = placed.count === plan.orders.length;

    /*
     * The window counts as traded only once every order of the plan is out. Anything short of that
     * (a rejection, or buys deferred until the sells settle) leaves it open, so the next tick plans
     * again from whatever actually filled instead of holding a half-rebalanced portfolio for a month.
     */
    if (complete) {
      this.setState({
        floors: Object.fromEntries([...plan.floors].map(([symbol, floor]) => [symbol, floor.toFixed(2)])),
        lastWindow: window,
      });
    }

    this.onMessage?.(
      [
        ...header,
        ...placed.lines,
        '',
        `${placed.count} of ${plan.orders.length} order(s) placed.`,
        ...(complete ? [] : ['The rest is replanned on the next tick, from what has filled by then.']),
      ].join('\n')
    );
  }

  /* Interval-driven: the runtime never feeds this strategy candles. */
  protected override async processCandle(_candle: OneMinuteBatchedCandle): Promise<OrderAdvice | void> {
    throw new Error(`"${MomentumPortfolioStrategy.NAME}" runs on a clock and does not process candles.`);
  }

  #lastWindow(): string | undefined {
    const value = this.state?.['lastWindow'];
    return typeof value === 'string' ? value : undefined;
  }

  /** The floors the last rebalance worked out, kept in state so a tick can arm them without ranking. */
  #floors(): Map<string, string> {
    const value = this.state?.['floors'];
    if (typeof value !== 'object' || value === null) {
      return new Map();
    }
    return new Map(Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
  }

  /**
   * Rests a protective stop under each holding that has a floor and does not already have one.
   *
   * Idempotent on purpose, because it runs on every tick of a traded month: a holding whose stop is
   * already working is left alone, and one whose stop was hit is not given another, since the
   * position it protected is gone.
   *
   * "Already working" is judged by the symbol alone, not by the price the stop rests at, so a stop
   * left over from an earlier month is not moved to this month's floor. See {@link
   * MomentumPortfolioSchema}'s `atrMultiple` for what that costs.
   */
  async #armFloors(api: NonNullable<TriggerContext['api']>, broker: TriggerContext['broker']): Promise<void> {
    const floors = this.#floors();
    if (floors.size === 0) {
      return;
    }

    const open = await api.getOrders({status: 'open'});
    if (open.some(order => order.type === AlpacaOrderType.MARKET)) {
      /* The rebalance is still filling, so no position is final enough to size a stop against. */
      return;
    }

    const protectedAlready = new Set(
      open.filter(order => order.type === AlpacaOrderType.STOP).map(order => order.symbol)
    );
    const armed: string[] = [];

    for (const position of await api.getPositions()) {
      const floor = floors.get(position.symbol);
      if (floor === undefined || protectedAlready.has(position.symbol)) {
        continue;
      }
      const size = new Big(position.qty).abs();
      if (size.lte(0)) {
        continue;
      }
      try {
        await broker.placeStopOrder(new TradingPair(position.symbol, 'USD'), {
          side: OrderSide.SELL,
          size: size.round(4, Big.roundDown).toFixed(),
          stopPrice: floor,
        });
        armed.push(`${position.symbol} at ${floor}`);
      } catch (error) {
        armed.push(`FAILED ${position.symbol}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }

    if (armed.length > 0) {
      this.onMessage?.([`**Floors armed**`, '', ...armed].join('\n'));
    }
  }

  /** Sells first, then buys sized from the cash those sells actually realised. */
  async #place(
    broker: TriggerContext['broker'],
    api: NonNullable<TriggerContext['api']>,
    plan: RebalancePlan,
    prices: Map<string, Big>
  ): Promise<{count: number; lines: string[]}> {
    const lines: string[] = [];
    let count = 0;

    const send = async (symbol: string, side: OrderSide, size: Big) => {
      const pair = new TradingPair(symbol, 'USD');
      const quantity = size.round(4, Big.roundDown).toFixed();
      try {
        /* Cancel first: a resting protective order holds the shares a sell needs. */
        await broker.cancelOpenOrders(pair);
        await broker.placeMarketOrder(pair, {side, size: quantity, sizeInCounter: false});
        count++;
        lines.push(`${side === OrderSide.SELL ? 'SELL' : 'BUY '} ${symbol} ${quantity}`);
      } catch (error) {
        lines.push(`FAILED ${symbol}: ${error instanceof Error ? error.message : String(error)}`);
      }
    };

    for (const order of plan.orders.filter(entry => entry.kind === 'sell')) {
      await send(order.symbol, OrderSide.SELL, order.size);
    }

    const buys = plan.orders.filter(order => order.kind === 'buy');
    if (buys.length === 0) {
      return {count, lines};
    }

    /*
     * Buys are sized from settled cash, never from equity: equity counts positions just sold, and
     * spending it would have the broker fund the difference on margin.
     */
    const cash = new Big((await api.getAccount()).cash);
    const wanted = buys.reduce((sum, order) => {
      const price = prices.get(order.symbol);
      return price === undefined ? sum : sum.plus(order.size.times(price));
    }, new Big(0));
    const scale = wanted.lte(0) || cash.gte(wanted) ? new Big(1) : cash.div(wanted);

    if (scale.lt(MIN_BUY_SCALE)) {
      /* Scaling to a fraction would build a portfolio of crumbs; the next tick sizes from real cash. */
      lines.push(
        `No buys: cash ${cash.toFixed(2)} covers ${scale.times(100).toFixed(1)}% of the target. Sells are working.`
      );
      return {count, lines};
    }

    for (const order of buys) {
      await send(order.symbol, OrderSide.BUY, order.size.times(scale));
    }
    return {count, lines};
  }
}
