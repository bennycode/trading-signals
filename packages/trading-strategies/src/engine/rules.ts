import Big from 'big.js';
import type {BigSource} from 'big.js';
import type {StringValue} from 'ms';
import {z} from 'zod';
import type {Candle, OneMinuteBatchedCandle} from '@typedtrader/exchange';
import {IndicatorInputShape, type TechnicalIndicator} from 'trading-signals';
import {BatchedIndicator} from '../util/BatchedIndicator.js';
import {trailStop} from '../util/trailStop.js';
import {positiveNumberString} from '../util/validators.js';
import type {CloseRule, IndicatorDeclaration, PositionFacts} from './types.js';

/**
 * Declares an indicator on a timeframe. The engine creates it from the parsed config, rolls the
 * session's one-minute candles up to `interval`, and exposes its result to rules under the name
 * it was declared with. Rules never see the indicator itself, only its latest result.
 *
 * `warmUpBars` is how many past bars of that size to feed it before the first live candle, for an
 * indicator whose rule should be able to fire straight away rather than after the session has sat
 * through its period. One request is shared by every config, so the count is fixed.
 */
export function every<Result, Config>(
  interval: StringValue | ((config: Config) => StringValue),
  create: (config: Config) => TechnicalIndicator<Result, number>,
  warmUpBars?: number
): IndicatorDeclaration<Result, Config> {
  if (warmUpBars !== undefined && typeof interval === 'function') {
    throw new Error('History can only be fetched for a fixed bar size, because every config shares the one request');
  }

  return {
    create: config => {
      const duration = typeof interval === 'function' ? interval(config) : interval;
      const indicator = create(config);
      const field = indicator.inputShape === IndicatorInputShape.VOLUME ? 'volume' : 'close';
      return new BatchedIndicator(duration, indicator, bar => bar[field].toNumber());
    },
    ...(warmUpBars !== undefined && typeof interval !== 'function'
      ? {history: {count: warmUpBars, interval}}
      : undefined),
  };
}

/**
 * Declares something derived once from past bars, which rules then read by name like an indicator
 * result. It is what a strategy needs when a setting is supposed to come from the market rather
 * than from the user: a sensible offset, a gate on whether the instrument suits the strategy at
 * all. The engine fetches `count` bars of `interval` from the broker before the session starts.
 *
 * Returning `undefined` means "could not decide", and because facts reach rules through getters
 * that throw on an absent result, every rule reading it simply does not fire. A strategy that
 * must not trade without a derived setting therefore needs no guard of its own.
 */
export function fromHistory<Result, Config>(
  count: number,
  interval: StringValue,
  compute: (candles: Candle[], config: Config) => Result | undefined
): IndicatorDeclaration<Result, Config> {
  return {
    create: config => {
      let result: Result | undefined;
      let decided = false;
      const decide = (candles: Candle[]) => {
        result = compute(candles, config);
        decided = true;
      };

      return {
        add: () => {},
        // Deciding on no history at all keeps a value that comes from config alone available.
        getResult: () => {
          if (!decided) {
            decide([]);
          }
          return result;
        },
        warmUp: decide,
      };
    },
    history: {count, interval},
  };
}

/** The ways of saying where one kill switch goes, of which a config may use one. */
const EXCLUSIVE_FORMS = [
  ['stopLossPct', 'stopLossNominal', 'stopLossPrice', 'stopLossAtr'],
  ['takeProfitPct', 'takeProfitNominal', 'takeProfitPrice'],
] as const;

/**
 * The thresholds {@link protection} reads when a strategy offers them as config. A strategy
 * extends this schema and adds that rule, so the settings a user sees and the rules that act on
 * them cannot drift apart. Every threshold is optional: a strategy whose user sets none of them
 * runs unprotected.
 */
export const ProtectionSchema = z
  .object({
    /**
     * The instrument's average true range, which places the floor a volatility-scaled distance below
     * the entry instead of a percentage guessed per name. Read once when the strategy is set up
     * rather than followed live, so a quiet stretch cannot creep the floor up into a position it was
     * already protecting — `exchange-cli trail <ticker> --dry-run` reports the current reading.
     *
     * The floor never moves after that. A trailing stop ratchets up and so eventually sells every
     * position it protects, including the winners that pay for the losers.
     */
    stopLossAtr: positiveNumberString.optional(),
    /** Average ranges between the entry and the floor. Needs {@link stopLossAtr} to mean anything. */
    stopLossAtrMultiple: positiveNumberString.default('2'),
    /** Sell everything and stop once the position is down this much counter currency. */
    stopLossNominal: positiveNumberString.optional(),
    /**
     * `"limit"` (the default) offers exactly the threshold, so the loss taken is the loss
     * configured. It can rest unfilled above a market that gapped straight through it, which
     * leaves the position unprotected until price comes back: `"market"` takes whatever the
     * market offers instead and always fills.
     */
    stopLossOrder: z.enum(['limit', 'market']).default('limit'),
    /** Sell everything and stop once the position is down this many percent. */
    stopLossPct: positiveNumberString.optional(),
    /** Sell everything and stop once price reaches this, wherever the position was entered. */
    stopLossPrice: positiveNumberString.optional(),
    /** Sell everything and stop once the position is up this much counter currency. */
    takeProfitNominal: positiveNumberString.optional(),
    /** See `stopLossOrder` for the trade-off between `"limit"` (the default) and `"market"`. */
    takeProfitOrder: z.enum(['limit', 'market']).default('limit'),
    /** Sell everything and stop once the position is up this many percent. */
    takeProfitPct: positiveNumberString.optional(),
    /** Sell everything and stop once price reaches this, wherever the position was entered. */
    takeProfitPrice: positiveNumberString.optional(),
  })
  .check(ctx => {
    for (const forms of EXCLUSIVE_FORMS) {
      const given = forms.filter(form => ctx.value[form] !== undefined);
      if (given.length > 1) {
        ctx.issues.push({
          code: 'custom',
          input: ctx.value,
          message: `${given.join(' and ')} are one exit said in different units, so set only one of them`,
        });
      }
    }
  });

export type ProtectionSettings = z.output<typeof ProtectionSchema>;

/**
 * Reads a value that a rule's `when` has already proved present, for the `limit` and sizing
 * callbacks that run afterwards. Throwing rather than substituting a fallback keeps a wrong price
 * or size from reaching the broker as an order.
 */
export function required<T>(value: T | null | undefined, what: string): T {
  if (value === undefined || value === null) {
    throw new Error(`${what} is missing although the rule reading it matched`);
  }
  return value;
}

/** The facts a protective rule reads. Declaring it separately keeps these helpers strategy-agnostic. */
export interface ProtectionFacts<Config> {
  readonly candle: OneMinuteBatchedCandle;
  readonly config: Config;
  readonly position: PositionFacts | null;
}

/** A threshold written on a rule, or read from the strategy's own config at evaluation time. */
export type Threshold<Config> = BigSource | ((facts: ProtectionFacts<Config>) => BigSource | undefined);

export interface TrailingStopOptions<Config> extends ProtectionOptions<Config> {
  /**
   * The instrument's average range, as one reading rather than a live indicator: the trail is meant
   * to keep the distance it started with, so a range that widens later must not drag the stop in
   * towards a position it was already protecting.
   */
  atr?: Threshold<Config>;
  atrMultiple?: Threshold<Config>;
  pct?: Threshold<Config>;
  /**
   * A price the trail refuses to anchor below. Without it the anchor starts at the first high the
   * engine sees, which for a position opened elsewhere is whatever candle it attached on rather
   * than a price that means anything.
   */
  pivot?: (facts: ProtectionFacts<Config>) => BigSource | undefined;
}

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

function resolve<Config>(threshold: Threshold<Config> | undefined, facts: ProtectionFacts<Config>): Big | undefined {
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
function thresholdPrice<Config>(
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
function priceFor<Config>(
  options: ProtectionOptions<Config>,
  threshold: (facts: ProtectionFacts<Config>) => Big | undefined
): (facts: ProtectionFacts<Config>) => Big | undefined {
  return facts => {
    const kind = typeof options.as === 'function' ? options.as(facts) : options.as;
    return kind === 'limit' ? threshold(facts) : undefined;
  };
}

/**
 * One kill switch: an exit that fires when price reaches the threshold and then ends the
 * strategy. The engine re-places it until the position is gone and never opens again, because a
 * switch firing means the reason for holding was wrong.
 *
 * Judged on every candle rather than on the strategy's `interval`, because a stop that waits for
 * an hourly bar is not a stop.
 */
function killSwitch<Config>(
  label: string,
  sign: 1 | -1,
  options: ProtectionOptions<Config>
): CloseRule<ProtectionFacts<Config>> {
  const threshold = thresholdPrice(options, sign);
  const comparison = sign < 0 ? '<=' : '>=';

  return {
    because: facts => {
      const move = facts.position ? ` (${facts.position.unrealizedPct.toFixed(2)}%)` : '';
      return `${label}: close ${facts.candle.close.toFixed()}${move} ${comparison} ${threshold(facts)?.toFixed() ?? '?'}`;
    },
    limit: priceFor(options, threshold),
    then: 'finish',
    timeframe: '1m',
    when: facts => {
      const target = threshold(facts);
      if (target === undefined) {
        return false;
      }
      return sign < 0 ? facts.candle.close.lte(target) : facts.candle.close.gte(target);
    },
  };
}

/**
 * Sells the position and stops the strategy once price has fallen to the threshold.
 *
 * Contributes a rule that never fires while every threshold resolves to `undefined`, so a
 * strategy can expose them as optional config and run unprotected when none is set.
 */
export function stopLoss<Config>(options: ProtectionOptions<Config>): CloseRule<ProtectionFacts<Config>> {
  return killSwitch('Stop-loss', -1, options);
}

/** Sells the position and stops the strategy once price has risen to the threshold. */
export function takeProfit<Config>(options: ProtectionOptions<Config>): CloseRule<ProtectionFacts<Config>> {
  return killSwitch('Take-profit', 1, options);
}

/**
 * Both kill switches, wired to the settings of {@link ProtectionSchema}. A strategy extending
 * that schema adds this one rule instead of repeating the wiring, which is what keeps every
 * strategy's protection settings meaning the same thing.
 */
export function protection<Config extends ProtectionSettings>(): CloseRule<ProtectionFacts<Config>>[] {
  return [
    stopLoss<Config>({
      as: ({config}) => config.stopLossOrder,
      atr: ({config}) => config.stopLossAtr,
      atrMultiple: ({config}) => config.stopLossAtrMultiple,
      nominal: ({config}) => config.stopLossNominal,
      pct: ({config}) => config.stopLossPct,
      price: ({config}) => config.stopLossPrice,
    }),
    takeProfit<Config>({
      as: ({config}) => config.takeProfitOrder,
      nominal: ({config}) => config.takeProfitNominal,
      pct: ({config}) => config.takeProfitPct,
      price: ({config}) => config.takeProfitPrice,
    }),
  ];
}

/**
 * Sells the position once price falls away from the best price seen since it opened, by `pct`
 * percent or by `atrMultiple` average ranges. The anchor only ever moves in the position's favour,
 * so the threshold never loosens. Stops the strategy, like {@link stopLoss}.
 *
 * Given both distances it trails by the looser of them, so neither unit can tighten the stop the
 * other allows — see {@link trailStop}.
 */
export function trailingStop<Config>(options: TrailingStopOptions<Config>): CloseRule<ProtectionFacts<Config>> {
  const anchor = (facts: ProtectionFacts<Config>): Big | undefined => {
    if (!facts.position) {
      return undefined;
    }
    const pivot = options.pivot?.(facts);
    const floor = pivot === undefined ? undefined : new Big(pivot);
    return floor?.gt(facts.position.bestPrice) ? floor : facts.position.bestPrice;
  };

  const threshold = (facts: ProtectionFacts<Config>): Big | undefined => {
    const peak = anchor(facts);
    const atr = resolve(options.atr, facts);
    const atrMultiple = resolve(options.atrMultiple, facts);
    const trailDownPct = resolve(options.pct, facts);

    if (peak === undefined) {
      return undefined;
    }

    if (atr !== undefined && atrMultiple !== undefined) {
      return trailDownPct === undefined
        ? trailStop({atr, atrMultiple, peak})
        : trailStop({atr, atrMultiple, peak, trailDownPct});
    }

    return trailDownPct === undefined ? undefined : trailStop({peak, trailDownPct});
  };

  return {
    because: facts =>
      `Trailing stop: close ${facts.candle.close.toFixed()} <= ${threshold(facts)?.toFixed() ?? '0'} (best ${anchor(facts)?.toFixed() ?? '0'})`,
    limit: priceFor(options, threshold),
    then: 'finish',
    timeframe: '1m',
    when: facts => {
      const stop = threshold(facts);
      return stop !== undefined && facts.candle.close.lte(stop);
    },
  };
}
