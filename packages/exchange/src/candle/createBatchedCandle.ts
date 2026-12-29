import {Big} from 'big.js';
import type {Candle} from '../broker/Broker.js';
import type {BatchedCandle} from './BatchedCandle.js';

function widen(accumulator: BatchedCandle, candle: Candle): BatchedCandle {
  const {high, highAsk, low, lowAsk} = accumulator;
  candle.lowAsk ??= candle.low;
  candle.highAsk ??= candle.high;

  return {
    base: accumulator.base,
    change: accumulator.change,
    close: accumulator.close,
    closeAsk: accumulator.closeAsk,
    counter: accumulator.counter,
    high: high.gte(candle.high) ? high : new Big(candle.high),
    highAsk: highAsk.gte(candle.highAsk) ? highAsk : new Big(candle.highAsk),
    isNegative: accumulator.isNegative,
    isPositive: accumulator.isPositive,
    low: low.lte(candle.low) ? low : new Big(candle.low),
    lowAsk: lowAsk.lte(candle.lowAsk) ? lowAsk : new Big(candle.lowAsk),
    medianPrice: accumulator.medianPrice,
    open: accumulator.open,
    openAsk: accumulator.openAsk,
    openTimeInISO: accumulator.openTimeInISO,
    openTimeInMillis: accumulator.openTimeInMillis,
    sizeInMillis: accumulator.sizeInMillis,
    volume: accumulator.volume.plus(candle.volume),
    // Weighted median price stays "0" and will be assigned later
    weightedMedianPrice: accumulator.weightedMedianPrice,
  };
}

export function createBatchedCandle(batch: Candle[], desiredIntervalInMillis: number): BatchedCandle {
  const openTimesArray = batch.map(candle => candle.openTimeInMillis);
  batch = batch.filter((candle, index) => index === openTimesArray.indexOf(candle.openTimeInMillis));
  const firstCandle = batch[0];
  const lastCandle = batch.at(-1);
  if (!firstCandle || !lastCandle) {
    throw new Error('A batched candle needs at least one candle to describe');
  }
  const isPositive = new Big(lastCandle.close).gt(firstCandle.open);

  const accumulator: BatchedCandle = {
    base: firstCandle.base,
    change: new Big(lastCandle.close).minus(firstCandle.open).div(firstCandle.open).times(100),
    close: new Big(lastCandle.close),
    closeAsk: new Big(lastCandle.closeAsk || lastCandle.close),
    counter: firstCandle.counter,
    high: new Big(firstCandle.high),
    highAsk: new Big(firstCandle.highAsk || firstCandle.high),
    isNegative: !isPositive,
    isPositive,
    low: new Big(firstCandle.low),
    lowAsk: new Big(firstCandle.lowAsk || firstCandle.low),
    medianPrice: new Big(0),
    open: new Big(firstCandle.open),
    openAsk: new Big(firstCandle.openAsk || firstCandle.open),
    openTimeInISO: firstCandle.openTimeInISO,
    openTimeInMillis: firstCandle.openTimeInMillis,
    sizeInMillis: desiredIntervalInMillis,
    volume: new Big(0),
    weightedMedianPrice: new Big(0),
  };

  const batchedCandle: BatchedCandle = batch.reduce(widen, accumulator);

  // Note: There can be candles with a volume of "0.00000000"
  const weightedMedianPrice = batchedCandle.volume.eq(0)
    ? batchedCandle.close
    : batch
        .map(candle => {
          const medianPrice = new Big(candle.low).plus(candle.high).div(2);
          return new Big(candle.volume).mul(medianPrice);
        })
        .reduce((medianSum1, medianSum2) => medianSum1.plus(medianSum2))
        .div(batchedCandle.volume);

  batchedCandle.medianPrice = new Big(batchedCandle.high).plus(batchedCandle.low).div(2);
  batchedCandle.weightedMedianPrice = weightedMedianPrice;

  return batchedCandle;
}
