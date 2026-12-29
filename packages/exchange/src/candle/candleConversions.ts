import {Big} from 'big.js';
import type {Candle} from '../broker/Broker.js';
import type {BatchedCandle} from './BatchedCandle.js';

export function toCandle(candle: BatchedCandle): Candle {
  return {
    base: candle.base,
    close: candle.close.valueOf(),
    counter: candle.counter,
    high: candle.high.valueOf(),
    low: candle.low.valueOf(),
    open: candle.open.valueOf(),
    openTimeInISO: candle.openTimeInISO,
    openTimeInMillis: candle.openTimeInMillis,
    sizeInMillis: candle.sizeInMillis,
    volume: candle.volume.valueOf(),
  };
}

export function formatBatchedCandle(candle: BatchedCandle) {
  return JSON.stringify(
    {
      base: candle.base,
      close: candle.close.valueOf(),
      counter: candle.counter,
      high: candle.high.valueOf(),
      low: candle.low.valueOf(),
      medianPrice: candle.medianPrice.valueOf(),
      open: candle.open.valueOf(),
      openTimeInISO: candle.openTimeInISO,
      openTimeInMillis: candle.openTimeInMillis,
      sizeInMillis: candle.sizeInMillis,
      volume: candle.volume.valueOf(),
      weightedMedianPrice: candle.weightedMedianPrice.valueOf(),
    },
    null,
    2
  );
}

export function getHighAndLow(candles: Candle[]): {high: Big; low: Big} {
  const reducer = (accumulator: {high: Big; low: Big}, candle: Candle): {high: Big; low: Big} => {
    const {high, low} = accumulator;
    return {
      high: high.gte(candle.high) ? high : new Big(candle.high),
      low: low.lte(candle.low) ? low : new Big(candle.low),
    };
  };

  const [firstCandle] = candles;
  if (!firstCandle) {
    throw new Error('A high and a low need at least one candle');
  }

  return candles.reduce(reducer, {
    high: new Big(firstCandle.high),
    low: new Big(firstCandle.low),
  });
}
