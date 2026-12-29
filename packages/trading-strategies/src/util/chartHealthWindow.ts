import type {BatchedCandle} from '@typedtrader/exchange';
import {getMaximum, getMinimum} from 'trading-signals';

/** What the checks need to know about one bar, once every indicator behind them has a value. */
export type Bar = {
  atr: number;
  close: number;
  fastAverage: number;
  high: number;
  low: number;
  obv: number;
  openTimeInISO: string;
  /** Close divided by the benchmark's close, or `null` while no benchmark has been fed. */
  relative: number | null;
  rsi: number;
  volume: number;
};

/** The two halves of the window, which every check that compares "then" with "now" reads. */
function olderAndRecentHalf(bars: readonly Bar[]) {
  const middle = Math.floor(bars.length / 2);
  return {older: bars.slice(0, middle), recent: bars.slice(middle)};
}

/** The extremes of the older half beside those of the recent one, which says what the chart stopped or started doing. */
export function compareHalves(window: readonly Bar[]) {
  const {older, recent} = olderAndRecentHalf(window);

  return {
    olderHigh: getMaximum(older.map(bar => bar.high)),
    olderIndexPeak: getMaximum(older.map(bar => bar.rsi)),
    olderLow: getMinimum(older.map(bar => bar.low)),
    olderVolumePeak: getMaximum(older.map(bar => bar.obv)),
    recentHigh: getMaximum(recent.map(bar => bar.high)),
    recentIndexPeak: getMaximum(recent.map(bar => bar.rsi)),
    recentLow: getMinimum(recent.map(bar => bar.low)),
    recentVolumePeak: getMaximum(recent.map(bar => bar.obv)),
  };
}

/** Volume traded on bars that closed higher, apart from the volume on bars that closed lower. */
export function volumesByDirection(window: readonly Bar[]) {
  const upVolumes: number[] = [];
  const downVolumes: number[] = [];

  window.forEach((bar, index) => {
    const previous = window[index - 1];

    if (!previous) {
      return;
    }

    if (bar.close > previous.close) {
      upVolumes.push(bar.volume);
    } else if (bar.close < previous.close) {
      downVolumes.push(bar.volume);
    }
  });

  return {downVolumes, upVolumes};
}

type IndicatorValues = Pick<Bar, 'atr' | 'fastAverage' | 'obv' | 'rsi'> & {benchmarkClose: number | null};

export function toBar(candle: BatchedCandle, {benchmarkClose, ...values}: IndicatorValues): Bar {
  const close = candle.close.toNumber();

  return {
    ...values,
    close,
    high: candle.high.toNumber(),
    low: candle.low.toNumber(),
    openTimeInISO: candle.openTimeInISO,
    relative: benchmarkClose === null ? null : close / benchmarkClose,
    volume: candle.volume.toNumber(),
  };
}
