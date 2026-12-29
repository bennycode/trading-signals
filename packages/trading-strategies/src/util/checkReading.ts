import type {WeaknessMeasure} from './HealthReport.js';
import {CHECKS} from './chartHealthChecks.js';

/**
 * In a downtrend the index tops out well short of overbought on rallies and reaches oversold on
 * dips. Those two ceilings are what "the index sits in its bear range" means, as opposed to the
 * midline crossing that fires in any flat market.
 */
export const BEAR_RANGE_CEILING = 60;

export const BEAR_RANGE_FLOOR = 30;

/**
 * How much heavier trade on down bars has to be before {@link CHECKS} counts it as distribution.
 *
 * A bare "more than" makes the check a coin flip whenever the two averages are close, and 17 points
 * is too much to hand to a tie: a reading of 2% more volume on down bars is one heavy session away
 * from reading 2% less. A tenth more volume on the down bars of a whole window is a tilt a reader
 * can defend. Reasoned rather than fitted, like the weights it guards.
 */
export const DISTRIBUTION_MARGIN = 0.1;

/**
 * How far below a still-rising fast average price has to fall, in average ranges, before
 * {@link CHECKS} calls it a break rather than a pullback.
 *
 * Measured in {@link ATR} rather than in percent so the same test means the same thing on a quiet
 * utility and on a chip maker: one average range is a normal day, and a price two of them under its
 * own average has not had a normal day. Without it the check waits for the average to turn, which
 * on a 50-bar average means waiting weeks after a break the chart already shows.
 */
export const FAST_AVERAGE_BREAK_IN_ATR = 2;

/** A check's verdict together with the comparisons it reached that verdict on. */
export type Reading = {fired: boolean | null; measures: WeaknessMeasure[]};

/** A check the window held nothing to read: it compared nothing, so it shows no numbers. */
export const UNREAD: Reading = {fired: null, measures: []};

export function measure(indicator: string, label: string, reading: number, limit: number): WeaknessMeasure {
  const deviation = limit === 0 ? null : ((reading - limit) / Math.abs(limit)) * 100;

  return {
    deviationPercent: deviation === null ? null : Math.round(deviation * 100) / 100,
    indicator,
    label,
    limit,
    reading,
  };
}
