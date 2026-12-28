import {ms} from 'ms';
import {describe, expect, it, vi} from 'vitest';
import minutes5 from '../../fixtures/alpaca/bars/minutes-5.json' with {type: 'json'};
import type {BatchedCandle} from '../candle/BatchedCandle.js';
import {CandleBatcher} from '../candle/CandleBatcher.js';
import {TradingPair} from '../TradingPair.js';
import {AlpacaMapper} from './AlpacaMapper.js';

describe('AlpacaMapper', () => {
  describe('mapInterval', () => {
    it('maps milliseconds into Alpaca-specific bar aggregation timeframes', () => {
      expect(() => AlpacaMapper.mapInterval(ms('1s'))).toThrowError();
      expect(AlpacaMapper.mapInterval(ms('1m'))).toBe('1Min');
      expect(AlpacaMapper.mapInterval(ms('7m'))).toBe('7Min');
      expect(AlpacaMapper.mapInterval(ms('59m'))).toBe('59Min');
      expect(AlpacaMapper.mapInterval(ms('1h'))).toBe('1Hour');
      expect(AlpacaMapper.mapInterval(ms('23h'))).toBe('23Hour');
      expect(AlpacaMapper.mapInterval(ms('1d'))).toBe('1Day');
      expect(() => AlpacaMapper.mapInterval(ms('2d'))).toThrowError();
    });
  });

  describe('toCandle', () => {
    it('can batch candles', () => {
      const candleSize = ms('5m');
      const onBatchedCandle = vi.fn().mockImplementation((candle: BatchedCandle) => {
        expect(candle.open.toString()).toBe('178.56');
        expect(candle.close.toString()).toBe('178.635');
        expect(candle.volume.toString()).toBe('102248');
        expect(candle.sizeInMillis).toBe(candleSize);
      });
      const cb = new CandleBatcher(candleSize);
      cb.on('batchedCandle', onBatchedCandle);

      const pair = new TradingPair('AAPL', 'USD');
      const candles = minutes5.map(bar => AlpacaMapper.toCandle(bar, pair, ms('1m')));
      candles.forEach(candle => cb.addToBatch(candle));
      expect(onBatchedCandle).toBeCalledTimes(1);
    });
  });
});
