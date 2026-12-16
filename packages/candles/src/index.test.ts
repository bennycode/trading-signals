import {type Candle as ExchangeCandle, CandleSchema} from '@typedtrader/exchange';
import {describe, expect, expectTypeOf, it} from 'vitest';
import {type Candle, datasets, getDataset} from './index.js';

describe('datasets', () => {
  it('keeps the public candle type in sync with the exchange schema', () => {
    expectTypeOf<Candle>().toEqualTypeOf<ExchangeCandle>();
  });

  it('has a unique id for every dataset', () => {
    const ids = datasets.map(dataset => dataset.id);

    expect(new Set(ids).size).toBe(ids.length);
  });

  it('returns every dataset by its id via getDataset', () => {
    for (const dataset of datasets) {
      expect(getDataset(dataset.id)).toBe(dataset);
    }
  });

  describe.each(datasets)('$id', dataset => {
    it('contains at least one candle', () => {
      expect(dataset.candles.length).toBeGreaterThan(0);
    });

    it('matches the candle schema', () => {
      const result = CandleSchema.array().safeParse(dataset.candles);

      expect(result.error?.message).toBeUndefined();
      expect(result.success).toBe(true);
    });

    it('is ordered by strictly increasing open time', () => {
      for (const [index, candle] of dataset.candles.entries()) {
        const previous = dataset.candles[index - 1];
        if (previous) {
          expect(candle.openTimeInMillis).toBeGreaterThan(previous.openTimeInMillis);
        }
      }
    });

    it('keeps "openTimeInISO" and "openTimeInMillis" in sync', () => {
      for (const candle of dataset.candles) {
        expect(new Date(candle.openTimeInISO).getTime()).toBe(candle.openTimeInMillis);
      }
    });

    it('uses the same candle size for all candles', () => {
      const sizes = new Set(dataset.candles.map(candle => candle.sizeInMillis));

      expect(sizes.size).toBe(1);
    });
  });
});
