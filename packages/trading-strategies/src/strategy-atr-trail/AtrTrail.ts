import Big from 'big.js';
import {z} from 'zod';
import {OrderPosition, OrderSide, OrderType, TradingPair} from '@typedtrader/exchange';
import type {Candle} from '@typedtrader/exchange';
import type {AccountSnapshot} from '../account/AccountLedger.js';
import type {AccountStrategy, Decision, DecisionOutcome, StrategyContext} from '../account/AccountRuntime.js';
import {AllAvailableAmount, type StopOrderAdvice} from '../trader/TradingSessionTypes.js';
import {AtrPercent} from '../util/AtrPercent.js';
import {DEFAULT_ATR_TRAIL_MULTIPLE} from '../util/atrUnits.js';
import {atrTrailStop} from '../util/trailStop.js';

const ONE_DAY_IN_MS = 86_400_000;
const ONE_MINUTE_IN_MS = 60_000;
const ONE_HOUR_IN_MS = 3_600_000;
const TRUE_RANGE_PERIOD = 14;
/** Enough daily bars for Wilder's smoothing to settle rather than the bare minimum to produce a number. */
const WARM_UP_BARS = 60;

export const AtrTrailSchema = z
  .object({
    /** Average ranges between the latest daily high and the stop. */
    atrMultiple: z.number().positive().default(DEFAULT_ATR_TRAIL_MULTIPLE),
    /** How often the stops are brought up. Each look banks the high of the day it runs on. */
    everyMs: z.number().int().positive().default(ONE_HOUR_IN_MS),
    /** The US-listed holdings to guard. */
    symbols: z.array(z.string().min(1)).min(1),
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
 * `newStop = max(oldStop, latestHigh - atrMultiple * ATR)`, with the ATR read off daily bars.
 *
 * The stop rests at the broker, so it protects the holding between looks and while the service is
 * down. Each look banks the high of the day it runs on; a day it does not run on is not recovered.
 *
 * It buys nothing and sells only through its stops. Each holding it is given becomes its own, bought
 * by hand or not, unless another strategy owns it or an order placed by hand still works on it: a stop
 * placed by hand holds the shares the trail's stop would need, so it waits until that one is cancelled.
 */
export class AtrTrail implements AccountStrategy {
  static readonly NAME = '@typedtrader/strategy-atr-trail';

  readonly id: string;
  readonly everyMs: number;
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
    this.takes = this.#config.symbols.map(symbol => new TradingPair(symbol, 'USD'));
    this.#state = AtrTrailStateSchema.parse(options.state ?? {});
  }

  /** What each holding was last told, so a stop waiting on every hourly look is reported once. */
  readonly #told = new Map<string, string>();

  get state(): AtrTrailState {
    return this.#state;
  }

  async decide(context: StrategyContext): Promise<Decision> {
    const pairs = this.takes.filter(pair => !busy(context.snapshot, pair));
    const held = pairs.filter(pair => heldOf(context.snapshot, pair).gt(0));
    const [daily, latest] = await Promise.all([
      context.market.getRecentCandlesForPairs(held, WARM_UP_BARS, ONE_DAY_IN_MS),
      context.market.getRecentCandlesForPairs(held, 1, ONE_MINUTE_IN_MS),
    ]);

    const stops = {...this.#state.stops};
    const decision = pairs.flatMap(pair => {
      const symbol = pair.base;
      const instrument = pair.asString('/');
      if (!held.includes(pair)) {
        // The stop filled or the holding was sold: nothing is left to guard, and nothing may rest.
        delete stops[symbol];
        const owns = context.owned.some(owned => owned.asString('/') === instrument);
        return owns ? [{orders: [], pair}] : [];
      }
      const price = latest.get(instrument)?.at(-1)?.close;
      const trailed = trailedStop(daily.get(instrument) ?? [], this.#config.atrMultiple);
      if (price === undefined || trailed === undefined) {
        this.onMessage?.(`${symbol}: no price or average range yet, so its stop stays where it is.`);
        return [];
      }
      const previous = stops[symbol] === undefined ? undefined : new Big(stops[symbol]);
      const raised = previous?.gte(trailed) ? previous : trailed;
      // A trigger at or above the market fires the moment it rests, selling what the stop exists to keep.
      const stop = [raised, previous].find(candidate => candidate?.lt(price));
      if (stop === undefined) {
        this.onMessage?.(
          `${symbol}: a stop at ${raised.toFixed(2)} would sell at ${price} at once, so none rests yet.`
        );
        return [];
      }
      stops[symbol] = stop.toFixed();
      const advice: StopOrderAdvice = {
        amount: AllAvailableAmount,
        amountIn: 'base',
        side: OrderSide.SELL,
        stopPrice: stop.toFixed(),
        type: OrderType.STOP,
      };
      return [{orders: [{advice, slot: 'stop'}], pair}];
    });
    this.#state = {...this.#state, stops};
    this.onSave?.();
    return decision;
  }

  onOutcome(outcome: DecisionOutcome): void {
    for (const {outcomes, pair} of outcome) {
      for (const result of outcomes) {
        if (result.status === 'placed' && 'stopPrice' in result.order) {
          this.#tellOnce(pair.base, `${pair.base}: stop rests at ${result.order.stopPrice}.`);
        } else if (result.status === 'refused' || result.status === 'waiting') {
          this.#tellOnce(pair.base, `${pair.base}: stop ${result.status}: ${result.reason.message}`);
        }
      }
    }
  }

  #tellOnce(symbol: string, text: string): void {
    if (this.#told.get(symbol) !== text) {
      this.#told.set(symbol, text);
      this.onMessage?.(text);
    }
  }
}

/** An order other than a stop is working, or the instrument could not be read: left alone until it can be. */
function busy(snapshot: AccountSnapshot, pair: TradingPair): boolean {
  const instrument = pair.asString('/');
  return (
    snapshot.unread.has(instrument) ||
    (snapshot.openOrders.get(instrument) ?? []).some(order => order.type !== OrderType.STOP)
  );
}

function heldOf(snapshot: AccountSnapshot, pair: TradingPair): Big {
  const balance = snapshot.balances.find(entry => entry.currency === pair.base);
  return balance?.position === OrderPosition.LONG ? new Big(balance.available).plus(balance.hold) : new Big(0);
}

/** `atrMultiple` average ranges below the latest daily high, or `undefined` before the range has settled. */
function trailedStop(daily: readonly Candle[], atrMultiple: number): Big | undefined {
  const range = new AtrPercent(TRUE_RANGE_PERIOD);
  for (const candle of daily) {
    range.add({close: Number(candle.close), high: Number(candle.high), low: Number(candle.low)});
  }
  const latestHigh = daily.at(-1)?.high;
  return range.atr === null || latestHigh === undefined ? undefined : atrTrailStop(latestHigh, range.atr, atrMultiple);
}
