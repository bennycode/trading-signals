import type {z} from 'zod';
import {OrderSide, OrderType, TradingPair} from '@typedtrader/exchange';
import type {AccountStrategy, Decision, DecisionOutcome, StrategyContext} from '../account/AccountStrategy.js';
import {AllAvailableAmount, type StopOrderAdvice} from '../trader/TradingSessionTypes.js';
import {raisedStop} from './raisedStop.js';
import {type AtrTrailConfig, AtrTrailSchema, type AtrTrailState, AtrTrailStateSchema} from './atrTrailSchema.js';
import {busy, heldOf, restingStop, highestStop} from './guardedHolding.js';

const ONE_DAY_IN_MS = 86_400_000;
const ONE_MINUTE_IN_MS = 60_000;
/** Enough daily bars for Wilder's smoothing to settle rather than the bare minimum to produce a number. */
const WARM_UP_BARS = 60;
/** A whole day of minutes, extended hours included, so today's high is seen before its daily bar closes. */
const SESSION_MINUTES = 960;

/**
 * Keeps a resting stop under each holding it guards and only ever moves it up:
 * `newStop = max(oldStop, latestHigh - atrMultiple * ATR)`, with the ATR read off daily bars.
 *
 * The stop rests at the broker, so it protects the holding between looks and while the service is
 * down. Each look banks the high of the day so far; a day it does not run on is not recovered. Alpaca
 * rests a stop on a fractional holding for the day only, so such a stop is placed again on the first
 * look after the close, and a holding goes unguarded into a session the service is down for.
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
    this.takes = this.#config.symbols.map(symbol => new TradingPair(symbol, 'USD'));
    this.#state = AtrTrailStateSchema.parse(options.state ?? {});
  }

  /** What each holding was last told, so a stop waiting on every hourly look is reported once. */
  readonly #told = new Map<string, string>();

  static readonly stopPrice = raisedStop;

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
    const atrMultiple = this.#config.atrMultiple;
    const decision = pairs.flatMap(pair => {
      const symbol = pair.base;
      const instrument = pair.asString('/');
      if (!held.includes(pair)) {
        // The stop filled or the holding was sold: nothing is left to guard, and nothing may rest.
        delete stops[symbol];
        const owns = context.owned.some(owned => owned.asString('/') === instrument);
        return owns ? [{orders: [], pair}] : [];
      }
      const minutes = latest.get(instrument) ?? [];
      const price = minutes.at(-1)?.close;
      // The stop resting now counts too: one raised just before a restart may not have been saved.
      const oldStop = highestStop([stops[symbol], restingStop(context.snapshot, pair)]);
      const raised = AtrTrail.stopPrice({atrMultiple, daily: daily.get(instrument) ?? [], minutes, oldStop});
      if (price === undefined || raised === undefined) {
        this.onMessage?.(`${symbol}: no price or average range yet, so its stop stays where it is.`);
        return [];
      }
      // A trigger at or above the market fires the moment it rests, selling what the stop exists to keep.
      const stop = [raised, oldStop].find(candidate => candidate?.lt(price));
      if (stop === undefined) {
        this.onMessage?.(
          `${symbol}: a stop at ${raised.toFixed(2)} would sell at ${price} at once, so none rests yet.`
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
      for (const result of outcomes) {
        if ((result.status === 'placed' || result.status === 'kept') && 'stopPrice' in result.order) {
          // Only a stop the broker holds becomes the floor: one refused or waiting never protected anything.
          this.#state = {...this.#state, stops: {...this.#state.stops, [pair.base]: result.order.stopPrice}};
          this.onSave?.();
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
