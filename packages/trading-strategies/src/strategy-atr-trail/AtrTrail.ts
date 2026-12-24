import Big from 'big.js';
import {z} from 'zod';
import {OrderPosition, OrderSide, OrderType, TradingPair} from '@typedtrader/exchange';
import type {Balance, Candle} from '@typedtrader/exchange';
import type {AccountSnapshot} from '../account/AccountLedger.js';
import type {AccountStrategy, Decision, DecisionOutcome, StrategyContext} from '../account/AccountRuntime.js';
import {AllAvailableAmount, type StopOrderAdvice} from '../trader/TradingSessionTypes.js';
import {AtrPercent} from '../util/AtrPercent.js';
import {DEFAULT_ATR_TRAIL_MULTIPLE} from '../util/atrUnits.js';
import {percentTrailStop, trailStop} from '../util/trailStop.js';

const ONE_DAY_IN_MS = 86_400_000;
const ONE_MINUTE_IN_MS = 60_000;
const ONE_HOUR_IN_MS = 3_600_000;
/** Node.js runs a longer timer at once, so a longer interval would ask without pause. */
const MAX_TIMER_MS = 2_147_483_647;
const TRUE_RANGE_PERIOD = 14;
/** Enough daily bars for Wilder's smoothing to settle rather than the bare minimum to produce a number. */
const WARM_UP_BARS = 60;
/** A whole day of minutes, extended hours included, so today's high is seen before its daily bar closes. */
const SESSION_MINUTES = 960;

export const AtrTrailSchema = z
  .object({
    /**
     * Average ranges between the latest daily high and the stop, {@link DEFAULT_ATR_TRAIL_MULTIPLE} unless
     * `trailDownPct` is set. With both set, the lower stop of the two rests.
     */
    atrMultiple: z.number().positive().optional(),
    /** How often the stops are brought up. Each look banks the high of the day it runs on. */
    everyMs: z.number().int().positive().max(MAX_TIMER_MS).default(ONE_HOUR_IN_MS),
    /** The holdings to guard, each with the currency it is quoted in: `NET/USD`, `EUNL/EUR`. */
    symbols: z
      .array(z.string().regex(/^[^/\s]+\/[A-Z]{3}$/, 'Name a holding with its currency, like NET/USD or EUNL/EUR.'))
      .min(1)
      .refine(symbols => new Set(symbols).size === symbols.length, 'Name each symbol once.'),
    /** Percent between the latest daily high and the stop, for a holding whose average range is too tight a distance. */
    trailDownPct: z.number().positive().lt(100).optional(),
  })
  .strict();

export type AtrTrailConfig = z.input<typeof AtrTrailSchema>;

const AtrTrailStateSchema = z.looseObject({
  /** The trigger each holding's stop was last moved to, which the next one may not go below. */
  stops: z.record(z.string(), z.string()).default({}),
});

export type AtrTrailState = z.output<typeof AtrTrailStateSchema>;

/**
 * Keeps a resting stop under each holding it guards and only ever moves it up:
 * `newStop = max(oldStop, latestHigh - atrMultiple * ATR)`, with the ATR read off daily bars. The distance
 * can be a percentage of the high instead.
 *
 * The stop rests at the broker, so it protects the holding between looks and while the service is
 * down. Each look banks the high of the day so far; a day it does not run on is not recovered. Alpaca
 * rests a stop on a fractional holding for the day only, so such a stop is placed again on the first
 * look after the close, and a holding goes unguarded into a session the service is down for.
 *
 * A holding without minute bars, like a fund on Xetra, is followed by the price the broker reports for
 * it. Only the price at each look counts then, so a high between two looks is seen once its day has closed.
 *
 * It buys nothing and sells only through its stops. Each holding it is given becomes its own, bought
 * by hand or not, unless another strategy owns it or an order placed by hand still works on it. A lone
 * stop placed by hand is taken over instead: it is the floor to start from, replaced once a higher one is due.
 */
export class AtrTrail implements AccountStrategy {
  static readonly NAME = '@typedtrader/strategy-atr-trail';

  readonly id: string;
  readonly everyMs: number;
  readonly stopSlot = 'stop';
  readonly takes: readonly TradingPair[];
  readonly #config: z.output<typeof AtrTrailSchema>;
  #state: AtrTrailState;

  /** Set by whoever runs the strategy, to tell its user what it did. */
  onMessage?: (text: string) => void;
  /** Set by whoever runs the strategy, to keep its state across restarts. */
  onSave?: () => void;

  constructor(options: {config: AtrTrailConfig; id: string; state?: unknown}) {
    this.id = options.id;
    this.#config = AtrTrailSchema.parse(options.config);
    this.everyMs = this.#config.everyMs;
    this.takes = this.#config.symbols.map(symbol => TradingPair.fromString(symbol, '/'));
    this.#state = AtrTrailStateSchema.parse(options.state ?? {});
  }

  /** What each holding was last told, so a stop waiting on every hourly look is reported once. */
  readonly #told = new Map<string, string>();

  /**
   * `max(oldStop, latestHigh - distance)`, or `undefined` while there are too few days to tell. The
   * range comes from closed days only; the high also counts the minutes of the day still forming, and `price`.
   * The result may sit at or above the market: whether it can rest there is for the caller to check.
   */
  static stopPrice(options: {
    atrMultiple?: number | undefined;
    daily: readonly Candle[];
    minutes: readonly Candle[];
    oldStop?: Big | undefined;
    /** What the holding trades at now. */
    price?: string | undefined;
    trailDownPct?: number | undefined;
  }): Big | undefined {
    const {atrMultiple, daily, minutes, oldStop, price, trailDownPct} = options;
    const lastDay = daily.at(-1);
    if (lastDay === undefined) {
      return undefined;
    }
    const today = minutes.filter(minute => minute.openTimeInMillis >= lastDay.openTimeInMillis + ONE_DAY_IN_MS);
    const latestHigh = [...today.map(minute => minute.high), price ?? lastDay.high].reduce(
      (highest, high) => (highest.gte(high) ? highest : new Big(high)),
      new Big(lastDay.high)
    );
    const trailed =
      atrMultiple === undefined && trailDownPct !== undefined
        ? percentTrailStop(latestHigh, trailDownPct)
        : AtrTrail.#rangeStop(latestHigh, daily, atrMultiple, trailDownPct);
    if (trailed === undefined) {
      return undefined;
    }
    return oldStop?.gte(trailed) ? oldStop : trailed;
  }

  static #rangeStop(
    peak: Big,
    daily: readonly Candle[],
    atrMultiple = DEFAULT_ATR_TRAIL_MULTIPLE,
    trailDownPct?: number
  ): Big | undefined {
    const {atr} = AtrPercent.of(TRUE_RANGE_PERIOD, daily);
    if (atr === null) {
      return undefined;
    }
    return trailStop({atr, atrMultiple, peak, ...(trailDownPct === undefined ? {} : {trailDownPct})});
  }

  get state(): AtrTrailState {
    return this.#state;
  }

  async decide(context: StrategyContext): Promise<Decision> {
    const pairs = this.takes.filter(pair => !busy(context.snapshot, pair));
    const held = pairs.filter(pair => heldOf(context.snapshot, pair).gt(0));
    const [daily, latest] = await Promise.all([
      context.market.getRecentCandlesForPairs(held, WARM_UP_BARS, ONE_DAY_IN_MS),
      context.market.getRecentCandlesForPairs(held, SESSION_MINUTES, ONE_MINUTE_IN_MS),
    ]);

    const stops = {...this.#state.stops};
    const {atrMultiple, trailDownPct} = this.#config;
    const decision = pairs.flatMap(pair => {
      const instrument = pair.asString('/');
      if (!held.includes(pair)) {
        // The stop filled or the holding was sold: nothing is left to guard, and nothing may rest.
        delete stops[instrument];
        this.#tellOnce(instrument, `${instrument}: no such holding on this account, so there is nothing to guard.`);
        const owns = context.owned.some(owned => owned.asString('/') === instrument);
        return owns ? [{orders: [], pair}] : [];
      }
      const minutes = latest.get(instrument) ?? [];
      const price = minutes.at(-1)?.close ?? balanceOf(context.snapshot, pair)?.price?.amount;
      // The stop resting now counts too: one raised just before a restart may not have been saved.
      const oldStop = [stops[instrument], restingStop(context.snapshot, pair)]
        .flatMap(price => (price === undefined ? [] : [new Big(price)]))
        .reduce<Big | undefined>((highest, price) => (highest?.gte(price) ? highest : price), undefined);
      const raised = AtrTrail.stopPrice({
        atrMultiple,
        daily: daily.get(instrument) ?? [],
        minutes,
        oldStop,
        price,
        trailDownPct,
      });
      if (price === undefined || raised === undefined) {
        this.#tellOnce(instrument, `${instrument}: no price or average range yet, so its stop stays where it is.`);
        return [];
      }
      // A trigger at or above the market fires the moment it rests, selling what the stop exists to keep.
      const stop = [raised, oldStop].find(candidate => candidate?.lt(price));
      if (stop === undefined) {
        this.onMessage?.(
          `${instrument}: a stop at ${raised.toFixed(2)} would sell at ${price} at once, so none rests yet.`
        );
        return [];
      }
      const advice: StopOrderAdvice = {
        amount: AllAvailableAmount,
        amountIn: 'base',
        side: OrderSide.SELL,
        stopPrice: stop.toFixed(),
        type: OrderType.STOP,
      };
      return [{orders: [{advice, slot: this.stopSlot}], pair}];
    });
    this.#state = {...this.#state, stops};
    this.onSave?.();
    return decision;
  }

  onOutcome(outcome: DecisionOutcome): void {
    for (const {outcomes, pair} of outcome) {
      const instrument = pair.asString('/');
      for (const result of outcomes) {
        if ((result.status === 'placed' || result.status === 'kept') && 'stopPrice' in result.order) {
          // Only a stop the broker holds becomes the floor: one refused or waiting never protected anything.
          this.#state = {...this.#state, stops: {...this.#state.stops, [instrument]: result.order.stopPrice}};
          this.onSave?.();
          this.#tellOnce(instrument, `${instrument}: stop rests at ${result.order.stopPrice}.`);
        } else if (result.status === 'refused' || result.status === 'waiting') {
          this.#tellOnce(instrument, `${instrument}: stop ${result.status}: ${result.reason.message}`);
        }
      }
    }
  }

  #tellOnce(instrument: string, text: string): void {
    if (this.#told.get(instrument) !== text) {
      this.#told.set(instrument, text);
      this.onMessage?.(text);
    }
  }
}

/**
 * Left alone until it is not: an order other than a stop works on it, a second stop rests beside the
 * strategy's one (placed by hand, it holds shares a raised stop would need), or it could not be read.
 */
function busy(snapshot: AccountSnapshot, pair: TradingPair): boolean {
  const instrument = pair.asString('/');
  const open = snapshot.openOrders.get(instrument) ?? [];
  return snapshot.unread.has(instrument) || open.length > 1 || open.some(order => order.type !== OrderType.STOP);
}

/** The trigger of the one stop {@link busy} lets rest on an instrument. */
function restingStop(snapshot: AccountSnapshot, pair: TradingPair): string | undefined {
  const [order] = snapshot.openOrders.get(pair.asString('/')) ?? [];
  return order && 'stopPrice' in order ? order.stopPrice : undefined;
}

/** A balance goes by its symbol alone, so one quoted in another currency is a namesake: `SAP/EUR` is not New York's SAP. */
function balanceOf(snapshot: AccountSnapshot, pair: TradingPair): Balance | undefined {
  return snapshot.balances.find(
    ({currency, price}) => currency === pair.base && (price === undefined || price.currency === pair.counter)
  );
}

function heldOf(snapshot: AccountSnapshot, pair: TradingPair): Big {
  const balance = balanceOf(snapshot, pair);
  return balance?.position === OrderPosition.LONG ? new Big(balance.available).plus(balance.hold) : new Big(0);
}
