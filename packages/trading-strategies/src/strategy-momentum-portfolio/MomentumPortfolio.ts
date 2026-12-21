import Big from 'big.js';
import {z} from 'zod';
import {OrderPosition, OrderSide, OrderType, TradingPair} from '@typedtrader/exchange';
import type {Candle} from '@typedtrader/exchange';
import type {AccountSnapshot} from '../account/AccountLedger.js';
import type {AccountStrategy, Decision, DecisionOutcome, StrategyContext} from '../account/AccountRuntime.js';
import type {DesiredOrder} from '../account/OrderRouter.js';
import {AllAvailableAmount} from '../trader/TradingSessionTypes.js';
import {SP500_TICKERS} from '../util/sp500Tickers.js';
import {ATR_WARM_UP_DAYS, planRebalance, rankLatest} from './momentumRanking.js';
import type {Holding, MomentumBar, MomentumConfig, RebalanceOrder} from './momentumRanking.js';

const ONE_DAY_IN_MS = 86_400_000;
const ONE_MINUTE_IN_MS = 60_000;
/**
 * A holding worth less than this is dust: what is left after selling everything is rounded down to the
 * size increment. It cannot be sold, so counting it as a holding would leave the sale it needs pending
 * forever.
 */
const DUST_VALUE = new Big(1);
const ONE_HOUR_IN_MS = 3_600_000;

export const MomentumPortfolioSchema = z
  .object({
    /**
     * Names held on the account to hand to the strategy, which it then rebalances and floors as its
     * own. A position it does not own counts for nobody: it is left out of the ranking and of the
     * equity the sleeve is sized against, so a portfolio whose ownership was lost would buy a second
     * sleeve beside the first and leave the first without floors. Listing those names here gives them
     * back. One another strategy owns, or one with an order placed by hand still working, is not taken.
     *
     * A name is taken as soon as the strategy looks at the account, in a dry run as well, so the run
     * previews the rebalance the live one would place. Taking it keeps other strategies off it, so a
     * name the account no longer holds belongs out of the list.
     */
    adopt: z.array(z.string()).default([]),
    /**
     * How many average ranges below the price a holding's protective floor rests, or `0` for none.
     * Every holding's floor is set again from the latest price once a month's rebalance is done.
     *
     * Replayed over 2022-03 to 2026-12, `2` took the fall from 37.8% to 24.0% and the return from
     * 170.1% to 93.7%: the index's own risk, at more than the index's return.
     */
    atrMultiple: z.number().nonnegative().default(2),
    /**
     * Reports the orders it would place and places nothing. On by default, because the first
     * rebalance sells everything the strategy owns that is not in the ranking, and that is not a
     * thing to find out afterwards.
     */
    dryRun: z.boolean().default(true),
    /** How often the strategy looks at the account. A month missed while down is picked up next time. */
    everyMs: z.number().int().positive().default(ONE_HOUR_IN_MS),
    /** Largest number of orders one rebalance may place before it refuses and reports instead. */
    maxOrders: z.number().int().positive().default(60),
    /**
     * Names to hold. The measured edge sits near the head of the ranking and has faded by about rank
     * thirty, where the portfolio tracks the index instead.
     */
    topN: z.number().int().positive().default(20),
  })
  .strict();

export type MomentumPortfolioConfig = z.input<typeof MomentumPortfolioSchema>;

const MomentumStateSchema = z.looseObject({
  /**
   * The names from `adopt` the strategy has taken in, so each is brought into the portfolio once. A
   * name taken after the month was traded would otherwise sit outside the sleeve and under no floor
   * until the next month came round.
   */
  adopted: z.array(z.string()).default([]),
  /** The floor each holding rests under, from the last completed rebalance. */
  floors: z.record(z.string(), z.string()).default({}),
  /** The month whose rebalance was dry-run and reported, so it is reported once. */
  reportedWindow: z.string().nullable().default(null),
  /** The month whose rebalance was carried out in full. */
  tradedWindow: z.string().nullable().default(null),
});

export type MomentumState = z.output<typeof MomentumStateSchema>;

/** The formation window a moment belongs to: one rebalance per calendar month. */
export function windowKey(atMillis: number): string {
  return new Date(atMillis).toISOString().slice(0, 7);
}

function toBar(candle: Candle): MomentumBar {
  return {
    close: Number(candle.close),
    day: candle.openTimeInISO.slice(0, 10),
    high: Number(candle.high),
    low: Number(candle.low),
  };
}

/**
 * Holds the S&P 500's strongest names by 12-1 momentum, equal weighted, rebalanced monthly, each
 * holding resting above a protective floor. One screen sits on top of that return: a name whose
 * average range has collapsed is left out, since no floor can protect it. See
 * {@link MomentumConfig.minAtrPercent}, which is why the names held can differ from a pure 12-1
 * ranking such as the one the S&P 500 momentum report prints.
 *
 * Decides about the whole universe at once, so it runs as an {@link AccountStrategy}: each look at the
 * account either carries the month's rebalance forward or keeps every holding's floor in place. A
 * rebalance can take more than one look: sells go first, and buys sized against cash the sells have
 * not raised yet wait for the next one. The month counts as done once every order of the plan is out.
 */
export class MomentumPortfolio implements AccountStrategy {
  static readonly NAME = '@typedtrader/strategy-momentum-portfolio';

  readonly id: string;
  readonly everyMs: number;
  readonly takes: readonly TradingPair[];
  readonly #config: z.output<typeof MomentumPortfolioSchema>;
  readonly #universe: readonly string[];
  #state: MomentumState;
  /** The month of the decision in flight, and how many instruments its rebalance was planned for. */
  #pending: {planned: number; rebalancing: boolean; window: string} | undefined;

  /** Set by whoever runs the strategy, to tell its user what it did. */
  onMessage?: (text: string) => void;
  /** Set by whoever runs the strategy, to keep its state across restarts. */
  onSave?: () => void;

  constructor(options: {
    config: MomentumPortfolioConfig;
    id: string;
    state?: unknown;
    /** The names to rank, the S&P 500 unless given. */
    universe?: readonly string[];
  }) {
    this.id = options.id;
    this.#config = MomentumPortfolioSchema.parse(options.config);
    this.everyMs = this.#config.everyMs;
    this.takes = this.#config.adopt.map(symbol => new TradingPair(symbol, 'USD'));
    this.#universe = options.universe ?? SP500_TICKERS;
    this.#state = MomentumStateSchema.parse(options.state ?? {});
  }

  get state(): MomentumState {
    return this.#state;
  }

  async decide(context: StrategyContext): Promise<Decision> {
    const window = windowKey(context.now);
    this.#pending = {planned: 0, rebalancing: false, window};
    this.#noteAdopted(context);
    // A dry run places nothing, floors included, whatever an earlier live run left in the state.
    if (this.#config.dryRun && this.#state.tradedWindow === window) {
      return [];
    }
    if (this.#state.tradedWindow === window) {
      return this.#keepFloors(context, await this.#latestPrices(context));
    }

    const ranking = this.#rankingConfig();
    const needed = ranking.formationDays + ranking.skipDays + ATR_WARM_UP_DAYS;
    const universe = new Set(this.#universe);
    // Held names are priced even once they left the universe, so they can still be sold.
    const pairs = [
      ...this.#universe.map(symbol => new TradingPair(symbol, 'USD')),
      ...context.owned.filter(pair => !universe.has(pair.base)),
    ];
    const candles = await context.market.getRecentCandlesForPairs(pairs, needed, ONE_DAY_IN_MS);
    const bySymbol = new Map([...candles].map(([key, series]) => [key.split('/')[0] ?? key, series.map(toBar)]));
    const prices = new Map(
      [...bySymbol].flatMap(([symbol, bars]) => {
        const close = bars.at(-1)?.close;
        return close === undefined ? [] : [[symbol, new Big(close)] as const];
      })
    );
    // Names someone else holds are not its to trade, so the next in line takes their place and the month can finish.
    const ranked = new Map(
      [...bySymbol].filter(([symbol]) => {
        const pair = new TradingPair(symbol, 'USD');
        return universe.has(symbol) && !this.#heldByOthers(context, pair) && !this.#shorted(context, pair);
      })
    );
    // A buy still working has taken its cash but not yet given its shares, so weights read now are wrong.
    const latest = await this.#latestPrices(context);
    if (context.owned.some(pair => this.#busy(context.snapshot, pair))) {
      return this.#holdFloors(context, latest);
    }

    const unpriced = context.owned.filter(pair => this.#heldOf(context.snapshot, pair).gt(0) && !prices.has(pair.base));
    if (unpriced.length > 0) {
      // Planned without it, the holding would count for nothing and could lose its floor; nothing moves instead.
      this.onMessage?.(`Momentum rebalance waits: no price for ${unpriced.map(pair => pair.base).join(', ')}.`);
      return this.#holdFloors(context, latest);
    }
    const holdings = this.#holdings(context, prices);
    const plan = planRebalance({
      config: ranking,
      equity: this.#equity(context.snapshot, holdings),
      holdings,
      prices,
      target: rankLatest(ranked, ranking),
    });
    if ('refusal' in plan) {
      this.onMessage?.(`Momentum rebalance refused: ${plan.refusal}`);
      return this.#holdFloors(context, latest);
    }
    if (plan.orders.length > this.#config.maxOrders) {
      this.onMessage?.(
        `Momentum rebalance refused: ${plan.orders.length} orders exceeds the cap of ${this.#config.maxOrders}.`
      );
      return this.#holdFloors(context, latest);
    }

    const floors = Object.fromEntries([...plan.floors].map(([symbol, floor]) => [symbol, floor.toFixed(2)]));
    if (this.#config.dryRun) {
      if (this.#state.reportedWindow !== window) {
        this.onMessage?.(this.#describe(window, plan.orders, plan.perName));
        this.#save({...this.#state, reportedWindow: window});
      }
      return [];
    }

    this.#save({...this.#state, floors});
    const selling = plan.orders.some(order => order.kind === 'sell');
    const ready = this.#withinCash(
      plan.orders
        // Buys wait until every sell has filled: sized now, they would be cut down to the cash there is.
        .filter(order => !selling || order.kind === 'sell')
        .map(order => ({order, pair: new TradingPair(order.symbol, 'USD')}))
        // Busy instruments wait for their working order; positions it does not own are not its to trade.
        .filter(({pair}) => !this.#busy(context.snapshot, pair)),
      this.#freeCash(context.snapshot)
    );
    // A plan carried out only in part, or with its buys still to come, is planned again next time.
    const whole = !selling && ready.length === plan.orders.length;
    this.#pending = {planned: whole ? ready.length : -1, rebalancing: true, window};
    const trading = new Set(ready.map(({pair}) => pair.asString('/')));
    return [
      ...ready.map(({order, pair}) => ({orders: [{advice: this.#adviceFor(order), slot: 'rebalance'}], pair})),
      // Holdings this look does not trade keep a floor meanwhile, from this month's plan.
      ...this.#floorsFor(
        context,
        context.owned.filter(pair => !trading.has(pair.asString('/'))),
        symbol => plan.floors.get(symbol)?.toFixed(2),
        latest
      ),
    ];
  }

  /**
   * Reopens the month when a name from `adopt` arrived in the portfolio since the last look, so the
   * holding is weighed with the rest and gets a floor now rather than at the next month's rebalance.
   * Each name counts once, so this cannot keep reopening the same month.
   */
  #noteAdopted(context: StrategyContext): void {
    const held = this.takes
      .filter(pair => this.#owns(context, pair) && this.#heldOf(context.snapshot, pair).gt(0))
      .map(pair => pair.base);
    const fresh = held.filter(symbol => !this.#state.adopted.includes(symbol));
    /*
     * What it holds of `adopt` now, not every name ever taken: a holding whose ownership is lost a
     * second time drops out here, so taking it back counts as an arrival again rather than being
     * remembered as already seen and left out of the month.
     */
    if (fresh.length === 0 && held.length === this.#state.adopted.length) {
      return;
    }
    this.#save({
      ...this.#state,
      adopted: held,
      // The month is planned again, so a dry run reports the plan the holding is part of.
      ...(fresh.length > 0 ? {reportedWindow: null, tradedWindow: null} : {}),
    });
  }

  /** Buys scaled down together to the cash there is, so none is cut short by the order of placing. */
  #withinCash(
    ready: readonly {order: RebalanceOrder; pair: TradingPair}[],
    cash: Big
  ): {order: RebalanceOrder; pair: TradingPair}[] {
    const spend = ready.reduce((sum, {order}) => (order.kind === 'buy' ? sum.plus(order.spend) : sum), new Big(0));
    if (spend.lte(cash) || spend.eq(0)) {
      return [...ready];
    }
    const share = cash.div(spend);
    return ready.map(entry =>
      entry.order.kind === 'buy' ? {...entry, order: {...entry.order, spend: entry.order.spend.times(share)}} : entry
    );
  }

  /**
   * A rebalance is done once every order of it went out. A decision that left some waiting, for cash
   * the sells have not raised yet say, is planned again on the next look from what has filled by then.
   */
  onOutcome(outcome: DecisionOutcome): void {
    const pending = this.#pending;
    this.#pending = undefined;
    if (!pending?.rebalancing) {
      return;
    }
    // Floors placed beside the rebalance say nothing about it, so only its own slot counts.
    const rebalance = outcome.flatMap(({outcomes}) => outcomes.filter(result => result.slot === 'rebalance'));
    const placed = rebalance.filter(result => result.status === 'placed' || result.status === 'kept');
    // Done only if every planned instrument was routed and its order went out.
    const everyOrderOut = pending.planned >= 0 && placed.length === pending.planned;
    if (everyOrderOut) {
      this.#save({...this.#state, tradedWindow: pending.window});
      this.onMessage?.(`Momentum rebalance ${pending.window} is out: ${placed.length} order(s) placed.`);
    }
  }

  /** Once the month is traded: every holding's floor in place, and nothing kept that is no longer held. */
  #keepFloors(context: StrategyContext, prices: ReadonlyMap<string, Big>): Decision {
    return this.#floorsFor(context, context.owned, symbol => this.#state.floors[symbol], prices);
  }

  /** While a month cannot be traded, last month's floors stay under what is held; a dry run places none. */
  #holdFloors(context: StrategyContext, prices: ReadonlyMap<string, Big>): Decision {
    return this.#config.dryRun ? [] : this.#keepFloors(context, prices);
  }

  /**
   * What each holding trades at now, from its latest minute. A daily close is a day old, and a holding
   * that gapped through its floor since would get a stop the broker refuses instead of a sale.
   */
  async #latestPrices(context: StrategyContext): Promise<Map<string, Big>> {
    const candles = await context.market.getRecentCandlesForPairs(context.owned, 1, ONE_MINUTE_IN_MS);
    return new Map(
      [...candles].flatMap(([key, series]) => {
        const close = series.at(-1)?.close;
        return close === undefined ? [] : [[key.split('/')[0] ?? key, new Big(close)] as const];
      })
    );
  }

  /**
   * A floor for each instrument held, from `floorOf`, and none for one no longer held or with floors
   * turned off, which cancels a stop left resting. Instruments with a rebalance order working are left
   * alone.
   */
  #floorsFor(
    context: StrategyContext,
    pairs: readonly TradingPair[],
    floorOf: (symbol: string) => string | undefined,
    prices: ReadonlyMap<string, Big>
  ): Decision {
    return pairs
      .filter(pair => !this.#busy(context.snapshot, pair))
      .map(pair => {
        const floor = this.#config.atrMultiple === 0 ? undefined : floorOf(pair.base);
        const held = this.#heldOf(context.snapshot, pair);
        // Valued at its floor, the lowest it is meant to sell for, so dust gets no stop of its own.
        if (floor === undefined || held.times(floor).lt(DUST_VALUE)) {
          return {orders: [], pair};
        }
        // Gapped through its floor before the stop rested: a stop there would be refused, so it sells now.
        const price = prices.get(pair.base);
        const breached = price !== undefined && price.lte(floor);
        const orders: DesiredOrder[] = [
          {
            advice: breached
              ? {amount: AllAvailableAmount, amountIn: 'base', side: OrderSide.SELL, type: OrderType.MARKET}
              : {
                  amount: AllAvailableAmount,
                  amountIn: 'base',
                  side: OrderSide.SELL,
                  stopPrice: floor,
                  type: OrderType.STOP,
                },
            slot: 'floor',
          },
        ];
        return {orders, pair};
      });
  }

  /**
   * Whether someone other than this strategy holds the instrument: a position bought by hand, or left
   * by a strategy since removed. A floor sized to everything held would sell that too, so the strategy
   * leaves such an instrument out of its portfolio until `adopt` gives it to it.
   */
  #heldByOthers(context: StrategyContext, pair: TradingPair): boolean {
    // Either side counts: buying into someone's short would cover it for them.
    const balance = context.snapshot.balances.find(entry => entry.currency === pair.base);
    return !this.#owns(context, pair) && new Big(balance?.available ?? 0).plus(balance?.hold ?? 0).gt(0);
  }

  #owns(context: StrategyContext, pair: TradingPair): boolean {
    return context.owned.some(owned => owned.asString('/') === pair.asString('/'));
  }

  /**
   * Whether the account is short the instrument, which keeps it out of the ranking even when the
   * strategy owns it: the portfolio is long only, so a buy there would cover the short instead of
   * building the position the sizing planned. `adopt` can hand over a shorted name, so ownership alone
   * does not make a name safe to buy.
   */
  #shorted(context: StrategyContext, pair: TradingPair): boolean {
    const balance = context.snapshot.balances.find(entry => entry.currency === pair.base);
    if (!balance || balance.position !== OrderPosition.SHORT) {
      return false;
    }
    return new Big(balance.available).plus(balance.hold).gt(0);
  }

  /** Whether a rebalance order is still working on the instrument, which is left alone until it is not. */
  #busy(snapshot: AccountSnapshot, pair: TradingPair): boolean {
    const instrument = pair.asString('/');
    if (snapshot.unread.has(instrument)) {
      return true;
    }
    return (snapshot.openOrders.get(instrument) ?? []).some(order => order.type !== OrderType.STOP);
  }

  #adviceFor(order: RebalanceOrder): DesiredOrder['advice'] {
    if (order.kind === 'buy') {
      return {amount: order.spend, amountIn: 'counter', side: OrderSide.BUY, type: OrderType.MARKET};
    }
    const amount = order.reason === 'left the ranking' ? AllAvailableAmount : order.size;
    return {amount, amountIn: 'base', side: OrderSide.SELL, type: OrderType.MARKET};
  }

  /** What the strategy holds: the instruments it owns, at their latest close, dust left out. */
  #holdings(context: StrategyContext, prices: ReadonlyMap<string, Big>): Holding[] {
    return context.owned.flatMap(pair => {
      const size = this.#heldOf(context.snapshot, pair);
      const price = prices.get(pair.base);
      return price && size.times(price).gte(DUST_VALUE) ? [{price, size, symbol: pair.base}] : [];
    });
  }

  #heldOf(snapshot: AccountSnapshot, pair: TradingPair): Big {
    const balance = snapshot.balances.find(entry => entry.currency === pair.base);
    if (!balance || balance.position !== OrderPosition.LONG) {
      return new Big(0);
    }
    return new Big(balance.available).plus(balance.hold);
  }

  /** The portfolio's worth: free cash plus its own holdings, never positions another strategy owns. */
  #equity(snapshot: AccountSnapshot, holdings: readonly Holding[]): Big {
    return holdings.reduce((sum, holding) => sum.plus(holding.size.times(holding.price)), this.#freeCash(snapshot));
  }

  #freeCash(snapshot: AccountSnapshot): Big {
    return new Big(snapshot.balances.find(entry => entry.currency === 'USD')?.available ?? 0);
  }

  /**
   * The window and the one screen the ranking runs with. Not in the config on purpose: these decide
   * what the strategy *is*, and a portfolio whose formation window or eligibility differed from
   * another's would no longer be the same strategy under the same name. See
   * {@link MomentumConfig.minAtrPercent} for why the ranking is not purely the published 12-1.
   */
  #rankingConfig(): MomentumConfig {
    return {
      atrMultiple: this.#config.atrMultiple,
      formationDays: 252,
      minAtrPercent: 0.5,
      skipDays: 21,
      topN: this.#config.topN,
    };
  }

  #describe(window: string, orders: readonly RebalanceOrder[], perName: Big): string {
    return [
      `**Momentum rebalance ${window}** (dry run, nothing placed)`,
      '',
      `${orders.length} order(s), ${perName.toFixed(2)} per name.`,
      ...orders.map(order =>
        order.kind === 'buy'
          ? `BUY  ${order.symbol} for ${order.spend.toFixed(2)} (${order.reason})`
          : `SELL ${order.symbol} ${order.reason === 'left the ranking' ? 'all' : order.size.round(4, Big.roundDown).toFixed()} (${order.reason})`
      ),
      '',
      'Turn `dryRun` off to place these.',
    ].join('\n');
  }

  #save(state: MomentumState): void {
    this.#state = state;
    this.onSave?.();
  }
}
