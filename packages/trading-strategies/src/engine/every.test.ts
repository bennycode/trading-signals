import {CandleBatcher, type Candle} from '@typedtrader/exchange';
import {IndicatorInputShape, SMA, VROC, ZScore} from 'trading-signals';
import {describe, expect, it} from 'vitest';
import {every} from './rules.js';

function minute(index: number, volume: number): Candle {
  const time = Date.UTC(2026, 0, 1, 0, index);
  return {
    base: 'AAPL',
    close: '10',
    counter: 'USD',
    high: '10',
    low: '10',
    open: '10',
    openTimeInISO: new Date(time).toISOString(),
    openTimeInMillis: time,
    sizeInMillis: 60_000,
    volume: String(volume),
  };
}

describe('every', () => {
  it.each([
    {create: () => new VROC(1), field: 'volume'},
    {create: () => new ZScore(2, {inputShape: IndicatorInputShape.VOLUME}), field: 'volume'},
    {create: () => new SMA(2), field: 'close'},
  ] as const)('uses $field in both history and live updates', ({create, field}) => {
    const direct = create();
    const declaration = every('1m', create, 2);
    const history = declaration.create({});
    const live = declaration.create({});
    const candles = [minute(0, 100), minute(1, 200)];
    history.warmUp?.(candles);
    for (const candle of candles) {
      direct.add(Number(candle[field]));
      live.add(CandleBatcher.createOneMinuteBatchedCandle([candle]));
    }
    expect(history.getResult()).toEqual(direct.getResultOrThrow());
    expect(live.getResult()).toEqual(direct.getResultOrThrow());
    const next = minute(2, 300);
    history.add(CandleBatcher.createOneMinuteBatchedCandle([next]));
    expect(history.getResult()).toBe(direct.add(Number(next[field])));
  });
});
