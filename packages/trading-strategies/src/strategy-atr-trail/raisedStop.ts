import Big from 'big.js';
import type {Candle} from '@typedtrader/exchange';
import {AtrPercent} from '../util/AtrPercent.js';
import {atrTrailStop} from '../util/trailStop.js';

const ONE_DAY_IN_MS = 86_400_000;
const TRUE_RANGE_PERIOD = 14;

/**
 * `max(oldStop, latestHigh - atrMultiple * ATR)`, or `undefined` before the range has settled. The
 * range comes from closed days only; the high also counts the minutes of the day still forming.
 * The result may sit at or above the market: whether it can rest there is for the caller to check.
 */
export function raisedStop(options: {
  atrMultiple: number;
  daily: readonly Candle[];
  minutes: readonly Candle[];
  oldStop?: Big | undefined;
}): Big | undefined {
  const {atrMultiple, daily, minutes, oldStop} = options;
  const range = AtrPercent.of(TRUE_RANGE_PERIOD, daily);
  const lastDay = daily.at(-1);
  if (range.atr === null || lastDay === undefined) {
    return undefined;
  }
  const today = minutes.filter(minute => minute.openTimeInMillis >= lastDay.openTimeInMillis + ONE_DAY_IN_MS);
  const latestHigh = today.reduce(
    (highest, minute) => (highest.gte(minute.high) ? highest : new Big(minute.high)),
    new Big(lastDay.high)
  );
  const trailed = atrTrailStop(latestHigh, range.atr, atrMultiple);
  return oldStop?.gte(trailed) ? oldStop : trailed;
}
