import Big from 'big.js';
import type {BigSource} from 'big.js';
import type {OneMinuteBatchedCandle} from '@typedtrader/exchange';
import type {PositionFacts} from './types.js';
import {ProtectionSchema} from './protectionSchema.js';

/** The facts a protective rule reads. Declaring it separately keeps these helpers strategy-agnostic. */
export interface ProtectionFacts<Config> {
  readonly candle: OneMinuteBatchedCandle;
  readonly config: Config;
  readonly position: PositionFacts | null;
}

/** A threshold written on a rule, or read from the strategy's own config at evaluation time. */
export type Threshold<Config> = BigSource | ((facts: ProtectionFacts<Config>) => BigSource | undefined);

/** The order type a protective rule places, or read from config at evaluation time. */
export type OrderKind<Config> = 'limit' | 'market' | ((facts: ProtectionFacts<Config>) => 'limit' | 'market');

/**
 * Where a kill switch fires, which can be said in four equivalent units: away from the entry price
 * in percent, away from it in counter currency, away from it in average ranges, or as the price
 * itself. A rule given more than one resolves the least derived first, and
 * {@link ProtectionSchema} refuses a config that sets more than one so a user never relies on that
 * order.
 */
export interface ProtectionOptions<Config> {
  /**
   * `'market'` (the default) guarantees the exit fills at whatever the market offers. `'limit'`
   * offers exactly the threshold price instead, which is predictable but can miss a gap.
   */
  as?: OrderKind<Config>;
  /**
   * The instrument's average true range, which scales the distance to the instrument's own
   * volatility instead of a percentage guessed per name. Needs {@link ProtectionOptions.atrMultiple}.
   */
  atr?: Threshold<Config>;
  atrMultiple?: Threshold<Config>;
  nominal?: Threshold<Config>;
  pct?: Threshold<Config>;
  price?: Threshold<Config>;
}

export function resolve<Config>(
  threshold: Threshold<Config> | undefined,
  facts: ProtectionFacts<Config>
): Big | undefined {
  const value = typeof threshold === 'function' ? threshold(facts) : threshold;
  return value === undefined ? undefined : new Big(value);
}

/**
 * The price the position has to reach for a kill switch to fire. Every form comes back as a price,
 * which is also what the rule offers as its limit, so the exit goes at the threshold the user named
 * rather than wherever the market has moved by the time it trips.
 *
 * `sign` points away from the entry price in the direction the switch watches.
 */
export function thresholdPrice<Config>(
  options: ProtectionOptions<Config>,
  sign: 1 | -1
): (facts: ProtectionFacts<Config>) => Big | undefined {
  return facts => {
    const price = resolve(options.price, facts);
    if (price !== undefined) {
      return price;
    }
    const {position} = facts;
    if (!position || position.size.lte(0)) {
      return undefined;
    }
    const nominal = resolve(options.nominal, facts);
    if (nominal !== undefined) {
      return position.entryPrice.plus(nominal.div(position.size).mul(sign));
    }
    /*
     * A multiple on its own cannot place a threshold, so it is ignored until a range is given. That
     * lets the multiple carry a default while the rule stays inert until the user names the range,
     * which is how every other threshold here behaves when half-configured.
     */
    const atr = resolve(options.atr, facts);
    const atrMultiple = resolve(options.atrMultiple, facts);
    if (atr !== undefined && atrMultiple !== undefined) {
      return position.entryPrice.plus(atr.mul(atrMultiple).mul(sign));
    }
    const pct = resolve(options.pct, facts);
    return pct === undefined ? undefined : position.entryPrice.mul(new Big(1).plus(pct.div(100).mul(sign)));
  };
}

/**
 * Turns a threshold into the rule's limit price, or into `undefined` when the exit is to go at
 * market. Deciding it per evaluation rather than when the rule is built is what lets a strategy
 * offer the order type as a setting.
 */
export function priceFor<Config>(
  options: ProtectionOptions<Config>,
  threshold: (facts: ProtectionFacts<Config>) => Big | undefined
): (facts: ProtectionFacts<Config>) => Big | undefined {
  return facts => {
    const kind = typeof options.as === 'function' ? options.as(facts) : options.as;
    return kind === 'limit' ? threshold(facts) : undefined;
  };
}
