import type {StringValue} from 'ms';
import type {Candle} from '@typedtrader/exchange';
import {IndicatorInputShape, type TechnicalIndicator} from 'trading-signals';
import {BatchedIndicator} from '../util/BatchedIndicator.js';
import type {IndicatorDeclaration} from './types.js';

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
