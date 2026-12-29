import type {StringValue} from 'ms';

export type ChartHealthOptions = {
  fastAveragePeriod?: number;
  /** Bar size the fast average is measured on. Defaults to {@link ChartHealthOptions.timeframe}. */
  fastAverageTimeframe?: StringValue;
  /**
   * How many of the most recent bars the checks read, counted in bars of
   * {@link ChartHealthOptions.timeframe}. It also sets the distance over which a moving average
   * counts as falling and a range as expanding, so a shorter window makes the whole card quicker
   * to fire and quicker to change its mind.
   */
  lookback?: number;
  /** Bar size the volume line is measured on. Defaults to {@link ChartHealthOptions.timeframe}. */
  obvTimeframe?: StringValue;
  rsiPeriod?: number;
  /** Bar size the momentum index is measured on. Defaults to {@link ChartHealthOptions.timeframe}. */
  rsiTimeframe?: StringValue;
  /**
   * Bar size of the card itself: the clock the window advances on, and the default bar size for
   * every indicator that does not name its own.
   */
  timeframe?: StringValue;
  trueRangePeriod?: number;
  /** Bar size the average range is measured on. Defaults to {@link ChartHealthOptions.timeframe}. */
  trueRangeTimeframe?: StringValue;
};
