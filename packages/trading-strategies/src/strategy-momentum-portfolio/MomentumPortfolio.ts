import Big from 'big.js';
import {z} from 'zod';
import {OrderPosition, OrderSide, OrderType, TradingPair} from '@typedtrader/exchange';
import type {Candle} from '@typedtrader/exchange';
import type {AccountSnapshot} from '../account/AccountLedger.js';
import type {AccountStrategy, Decision, DecisionOutcome, StrategyContext} from '../account/AccountRuntime.js';
import type {DesiredOrder} from '../account/OrderRouter.js';
import {AllAvailableAmount} from '../trader/TradingSessionTypes.js';
import {SP500_TICKERS} from '../util/sp500Tickers.js';
import {
  ATR_WARM_UP_DAYS,
  cashHeldByLimits,
  entryLimit,
  inRegularSession,
  planRebalance,
  rankLatest,
  withinCash,
} from './momentumRanking.js';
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
    /**
     * Outside the regular session, buys names not held yet with limit orders, which brokers like
     * Alpaca also fill before the open and after the close, where a market order waits for the
     * regular session. Each limit sits one percent above a price at most 15 minutes old; without
     * one, overnight for instance, when the price feed is quiet, the buy is a market order. Inside
     * the regular session every buy is a market order, and an entry's limit still resting there is
     * swapped for one, so a price that ran past the limit does not leave the name unbought. A limit
     * that expires unfilled is placed again with the cash it was planned with. Sells and top-ups
     * stay market orders, so a holding's floor is never pulled for an order that may rest for hours.
     */
    extendedHours: z.boolean().default(false),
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
  /** The cash for each name this month's rebalance entered with a limit that has not filled yet. */
  entries: z.record(z.string(), z.string()).default({}),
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
 * holding resting above a protective floor.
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
  readonly #config: z.output<typeof MomentumPortfolioSchema>;
  readonly #universe: readonly string[];
  #state: MomentumState;
  /** The month of the decision in flight, and how many instruments its rebalance was planned for. */
  #pending: {entries?: Record<string, string>; planned: number; rebalancing: boolean; window: string} | undefined;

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
    this.#universe = options.universe ?? SP500_TICKERS;
    this.#state = MomentumStateSchema.parse(options.state ?? {});
  }

  get state(): MomentumState {
    return this.#state;
  }

  async decide(context: StrategyContext): Promise<Decision> {
    const window = windowKey(context.now);
    this.#pending = {planned: 0, rebalancing: false, window};
    // A dry run places nothing, floors included, whatever an earlier live run left in the state.
    if (this.#config.dryRun && this.#state.tradedWindow === window) {
      return [];
    }
    if (this.#state.tradedWindow === window) {
      const retries = await this.#retryEntries(context);
      const floors = this.#keepFloors(context, await this.#latestPrices(context));
      return [...floors.filter(({pair}) => !retries.some(retry => retry.pair.base === pair.base)), ...retries];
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
      [...bySymbol].filter(
        ([symbol]) => universe.has(symbol) && !this.#heldByOthers(context, new TradingPair(symbol, 'USD'))
      )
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
    const ready = withinCash(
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
    const limits = await this.#entryLimits(context, ready);
    this.#pending.entries = Object.fromEntries(
      ready.flatMap(({order}) =>
        order.kind === 'buy' && limits.has(order.symbol) ? [[order.symbol, order.spend.toFixed(2)]] : []
      )
    );
    return [
      ...ready.map(({order, pair}) => ({
        orders: [{advice: this.#adviceFor(order, limits.get(order.symbol)), slot: 'rebalance'}],
        pair,
      })),
      // Holdings this look does not trade keep a floor meanwhile, from this month's plan.
      ...this.#floorsFor(
        context,
        context.owned.filter(pair => !trading.has(pair.asString('/'))),
        symbol => plan.floors.get(symbol)?.toFixed(2),
        latest
      ),
    ];
  }

  /** The limit of each entry, a buy of a name not held, that has a fresh price to set it from. */
  async #entryLimits(
    context: StrategyContext,
    ready: readonly {order: RebalanceOrder; pair: TradingPair}[]
  ): Promise<Map<string, Big>> {
    if (!this.#config.extendedHours || inRegularSession(context.now)) {
      return new Map();
    }
    const entries = ready
      .filter(({order, pair}) => order.kind === 'buy' && this.#heldOf(context.snapshot, pair).eq(0))
      .map(({pair}) => pair);
    const spend = new Map(ready.map(({order}) => [order.symbol, order.kind === 'buy' ? order.spend : new Big(0)]));
    const candles = await context.market.getRecentCandlesForPairs(entries, 1, ONE_MINUTE_IN_MS);
    return new Map(
      [...candles].flatMap(([key, series]) => {
        const symbol = key.split('/')[0] ?? key;
        const limit = entryLimit(series.at(-1), spend.get(symbol) ?? new Big(0), context.now);
        return limit ? [[symbol, limit] as const] : [];
      })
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
      this.#save({...this.#state, entries: pending.entries ?? {}, tradedWindow: pending.window});
      this.onMessage?.(`Momentum rebalance ${pending.window} is out: ${placed.length} order(s) placed.`);
    }
  }

  /**
   * A buy for each entry whose limit ended without a share bought, with the cash it was planned with.
   * In the regular session one whose limit still rests is bought too: the router replaces the limit
   * in its slot with a market order, and the cash the limit held comes free with it.
   * Entries seen filled are let go, so one whose floor sold it later is not bought back.
   */
  async #retryEntries(context: StrategyContext): Promise<Decision> {
    const {snapshot} = context;
    const entries = Object.entries(this.#state.entries);
    const unfilled = entries.filter(([symbol]) => this.#heldOf(snapshot, new TradingPair(symbol, 'USD')).eq(0));
    if (unfilled.length < entries.length) {
      this.#save({...this.#state, entries: Object.fromEntries(unfilled)});
    }
    const swapping = inRegularSession(context.now);
    const retried = unfilled
      .map(([symbol, spend]) => ({
        order: {kind: 'buy', reason: 'entered the ranking', spend: new Big(spend), symbol} as const,
        pair: new TradingPair(symbol, 'USD'),
      }))
      // Swapping needs the orders it replaces read: unread, the router could not tell what is working.
      .filter(({pair}) => (swapping ? !snapshot.unread.has(pair.asString('/')) : !this.#busy(snapshot, pair)));
    const freed = cashHeldByLimits(retried.flatMap(({pair}) => snapshot.openOrders.get(pair.asString('/')) ?? []));
    const ready = withinCash(retried, this.#freeCash(snapshot).plus(freed));
    const limits = await this.#entryLimits(context, ready);
    return ready.map(({order, pair}) => ({
      orders: [{advice: this.#adviceFor(order, limits.get(order.symbol)), slot: 'rebalance'}],
      pair,
    }));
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
   * leaves such an instrument out of its portfolio until it is given to it.
   */
  #heldByOthers(context: StrategyContext, pair: TradingPair): boolean {
    const owns = context.owned.some(owned => owned.asString('/') === pair.asString('/'));
    // Either side counts: buying into someone's short would cover it for them.
    const balance = context.snapshot.balances.find(entry => entry.currency === pair.base);
    return !owns && new Big(balance?.available ?? 0).plus(balance?.hold ?? 0).gt(0);
  }

  /** Whether a rebalance order is still working on the instrument, which is left alone until it is not. */
  #busy(snapshot: AccountSnapshot, pair: TradingPair): boolean {
    const instrument = pair.asString('/');
    if (snapshot.unread.has(instrument)) {
      return true;
    }
    return (snapshot.openOrders.get(instrument) ?? []).some(order => order.type !== OrderType.STOP);
  }

  #adviceFor(order: RebalanceOrder, limit?: Big): DesiredOrder['advice'] {
    if (order.kind === 'buy') {
      return limit === undefined
        ? {amount: order.spend, amountIn: 'counter', side: OrderSide.BUY, type: OrderType.MARKET}
        : {amount: order.spend.div(limit), amountIn: 'base', price: limit, side: OrderSide.BUY, type: OrderType.LIMIT};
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
