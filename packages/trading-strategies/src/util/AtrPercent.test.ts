import {describe, expect, it} from 'vitest';
import {AtrPercent, atrToPercent} from './AtrPercent.js';

describe('atrToPercent', () => {
  it('expresses ATR as a percentage of price', () => {
    expect(atrToPercent(52.64, 740.53)).toBeCloseTo(7.11, 2);
  });

  it('makes volatility comparable across instruments regardless of nominal price', () => {
    // A $7 stock moving $0.49/bar is exactly as volatile as a $700 stock moving $49/bar.
    expect(atrToPercent(0.49, 7), 'same % despite a 100x price difference').toBeCloseTo(atrToPercent(49, 700), 10);
    expect(atrToPercent(0.49, 7), 'both read as ~7% per bar').toBeCloseTo(7, 10);
  });
});

describe('AtrPercent', () => {
  const candles = [
    {close: 10, high: 11, low: 9},
    {close: 11, high: 12, low: 10},
    {close: 12, high: 13, low: 11},
    {close: 13, high: 14, low: 12},
  ] as const;

  it('is not ready until the underlying ATR is stable', () => {
    const atrPercent = new AtrPercent(3);

    atrPercent.add(candles[0]);
    atrPercent.add(candles[1]);

    expect(atrPercent.isReady).toBe(false);
    expect(atrPercent.value).toBeNull();
    expect(atrPercent.atr).toBeNull();
  });

  it('warms up on a whole series in one call', () => {
    const atrPercent = AtrPercent.of(3, candles);

    expect(atrPercent.atr, 'the series leaves the same reading as adding each candle').toBe(2);
    expect(atrPercent.value).toBeCloseTo((2 / 13) * 100, 10);
  });

  it('reads the string prices a market-data feed reports', () => {
    const asStrings = candles.map(({close, high, low}) => ({
      close: `${close}`,
      high: `${high}`,
      low: `${low}`,
    }));

    expect(AtrPercent.of(3, asStrings).atr, 'strings give the same reading as numbers').toBe(2);
  });

  it('returns the ATR as a percent of the latest close once warmed up', () => {
    const atrPercent = new AtrPercent(3);

    candles.forEach(candle => atrPercent.add(candle));

    // ATR settles at 2 over these candles; latest close is 13 → 2 / 13 * 100.
    expect(atrPercent.atr).toBe(2);
    expect(atrPercent.value).toBeCloseTo((2 / 13) * 100, 10);
  });
});
