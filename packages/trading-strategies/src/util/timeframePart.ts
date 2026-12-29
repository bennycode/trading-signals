import {ms, type StringValue} from 'ms';
import {CandleBatcher, type BatchedCandle} from '@typedtrader/exchange';

/** One indicator with the bar size it reads, and the batcher that cuts the feed to that size. */
export type Part = {
  batcher: CandleBatcher;
  feed: (bar: BatchedCandle) => void;
  intervalInMillis: number;
  requiredInputs: number;
};

export function part(
  timeframe: StringValue,
  indicator: {getRequiredInputs: () => number},
  feed: (bar: BatchedCandle) => void
): Part {
  const intervalInMillis = ms(timeframe);

  return {
    batcher: new CandleBatcher(intervalInMillis),
    feed,
    intervalInMillis,
    requiredInputs: indicator.getRequiredInputs(),
  };
}
