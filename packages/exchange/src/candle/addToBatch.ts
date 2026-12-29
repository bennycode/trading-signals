import type {Candle} from '../broker/Broker.js';
import type {BatchedCandle} from './BatchedCandle.js';
import {createBatchedCandle} from './createBatchedCandle.js';

export function adjustCandle(candle: Candle, desiredIntervalInMillis: number): Candle {
  // Make a deep copy of the candle to avoid in-place modifications
  const newCandle = {...candle};
  newCandle.openTimeInMillis = candle.openTimeInMillis - (candle.openTimeInMillis % desiredIntervalInMillis);
  newCandle.openTimeInISO = new Date(newCandle.openTimeInMillis).toISOString();
  return newCandle;
}

export function addToBatch(
  candle: Candle,
  currentBatchArray: Candle[],
  desiredIntervalInMillis: number
): {
  currentBatchArray: Candle[];
  newBatch: BatchedCandle | undefined;
} {
  if (currentBatchArray.length === 0) {
    const adjustedCandle = adjustCandle(candle, desiredIntervalInMillis);
    currentBatchArray.push(adjustedCandle);
    if (adjustedCandle.sizeInMillis === desiredIntervalInMillis) {
      return {
        currentBatchArray: [],
        newBatch: createBatchedCandle(currentBatchArray, desiredIntervalInMillis),
      };
    }
  } else {
    const firstCandle = currentBatchArray[0];
    // Nothing to measure an interval against yet: this candle is what the batch starts from.
    const reach =
      firstCandle === undefined ? 0 : candle.openTimeInMillis + candle.sizeInMillis - firstCandle.openTimeInMillis;
    const isNextInterval = reach > desiredIntervalInMillis;
    const isEndOfCurrentInterval = reach === desiredIntervalInMillis;
    if (isNextInterval || isEndOfCurrentInterval) {
      if (isEndOfCurrentInterval) {
        currentBatchArray.push(candle);
      }
      const newBatch = createBatchedCandle(currentBatchArray, desiredIntervalInMillis);

      if (isEndOfCurrentInterval) {
        currentBatchArray = [];
      } else {
        const adjustedCandle = adjustCandle(candle, desiredIntervalInMillis);
        currentBatchArray = [adjustedCandle];
      }
      return {
        currentBatchArray: currentBatchArray,
        newBatch,
      };
    }
    currentBatchArray.push(candle);
  }
  return {
    currentBatchArray: currentBatchArray,
    newBatch: undefined,
  };
}
