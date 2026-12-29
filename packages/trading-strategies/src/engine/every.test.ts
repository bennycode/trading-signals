import {IndicatorInputShape, VROC, ZScore} from 'trading-signals';
import {describe, expect, it} from 'vitest';
import {required} from './rules.js';
import {every} from './indicatorDeclarations.js';
import {ONE_MINUTE_IN_MS} from './testing.js';
import {batched, flatCandles} from './testCandles.js';

function minute(index: number, close: string, volume: string) {
  const [candle] = flatCandles(1, close, index * ONE_MINUTE_IN_MS);
  return {...required(candle, 'one-minute candle'), volume};
}

describe('every', () => {
  it('feeds VROC volume through warm-up and the first live bar while price stays flat', () => {
    const vroc = every('1m', () => new VROC(1), 2).create({});

    vroc.warmUp?.([minute(0, '10', '100'), minute(1, '10', '200')]);
    expect(vroc.getResult()).toBe(100);

    vroc.add(batched(minute(2, '10', '300')));
    expect(vroc.getResult()).toBe(50);
  });

  it.each([
    {expected: 1, inputShape: IndicatorInputShape.PRICE},
    {expected: -1, inputShape: IndicatorInputShape.VOLUME},
  ])('uses the configured ZScore input of $inputShape', ({inputShape, expected}) => {
    const score = every('1m', () => new ZScore(2, {inputShape})).create({});

    score.add(batched(minute(0, '10', '200')));
    score.add(batched(minute(1, '20', '100')));
    expect(score.getResult()).toBe(expected);
  });
});
