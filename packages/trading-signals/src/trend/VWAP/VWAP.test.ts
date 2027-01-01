import {TradingSignal} from '../../base/Indicator.js';
import {expectReplacementMatchesReplay} from '../../fixtures/expectReplacementMatchesReplay.js';
import {testIndicatorContract} from '../../fixtures/testIndicatorContract.js';
import {VWAP} from './VWAP.js';

// @see https://github.com/cinar/indicatorts/blob/main/src/indicator/volume/volumeWeightedAveragePrice.test.ts
describe('VWAP', () => {
  describe('add', () => {
    it('handles zero volume correctly', () => {
      const vwap = new VWAP();
      const result = vwap.add({close: 9, high: 10, low: 8, volume: 0});
      expect(result).toBe(null);
    });

    it('keeps the running average when a candle has no trades yet', () => {
      const vwap = new VWAP();

      vwap.add({close: 10, high: 10, low: 10, volume: 100});

      const result = vwap.add({close: 20, high: 20, low: 20, volume: 0});

      expect(result, 'a candle without trades cannot move a volume-weighted average').toBe(10);
    });
  });

  describe('replace', () => {
    const traded = {close: 10, high: 10, low: 10, volume: 100};
    const untraded = {close: 20, high: 20, low: 20, volume: 0};

    it('withdraws the first result when all trades are removed', () => {
      expectReplacementMatchesReplay({
        create: () => new VWAP(),
        divergentInput: traded,
        inputs: [untraded, traded],
        replacementIndex: 0,
      });
    });

    it('reports the first signal when the correction adds the first trades', () => {
      expectReplacementMatchesReplay({
        create: () => new VWAP(),
        divergentInput: untraded,
        inputs: [traded, untraded],
        replacementIndex: 0,
      });
    });

    it('preserves smaller earlier trades when correcting a very large one', () => {
      expectReplacementMatchesReplay({
        create: () => new VWAP(),
        divergentInput: {...traded, volume: 1e20},
        inputs: [traded, untraded, traded],
        replacementIndex: 1,
      });
    });

    it('replaces the most recently added value', () => {
      const vwap = new VWAP();

      const data = [
        {close: 100, high: 100, low: 100, volume: 100},
        {close: 200, high: 200, low: 200, volume: 200},
        {close: 300, high: 300, low: 300, volume: 300},
        {close: 400, high: 400, low: 400, volume: 400},
      ] as const;

      data.forEach(input => {
        vwap.add(input);
      });
      expect(vwap.getResultOrThrow().toFixed()).toBe('300');

      const replaceValue = {close: 120, high: 120, low: 120, volume: 120};
      vwap.replace(replaceValue);
      expect(vwap.getResultOrThrow().toFixed(2)).toBe('214.44');

      vwap.replace(data[data.length - 1]);
      expect(vwap.getResultOrThrow().toFixed()).toBe('300');
    });

    it('replaces a candle that was first added without trades', () => {
      const vwap = new VWAP();

      vwap.add({close: 10, high: 10, low: 10, volume: 100});
      vwap.add({close: 20, high: 20, low: 20, volume: 0});

      const result = vwap.replace({close: 20, high: 20, low: 20, volume: 100});

      expect(result, 'replacing the untraded candle must not drop the candle before it').toBe(15);
    });
  });

  describe('getResultOrThrow', () => {
    it('calculates VWAP correctly', () => {
      const vwap = new VWAP();

      /*
       * Test data verified with:
       * https://github.com/cinar/indicatorts/blob/v2.2.2/src/indicator/volume/volumeWeightedAveragePrice.test.ts
       */
      const data = [
        {close: 9, high: 9, low: 9, volume: 100},
        {close: 11, high: 11, low: 11, volume: 110},
        {close: 7, high: 7, low: 7, volume: 80},
        {close: 10, high: 10, low: 10, volume: 120},
        {close: 8, high: 8, low: 8, volume: 90},
      ] as const;

      const expected = ['9.00', '10.05', '9.21', '9.44', '9.18'] as const;

      for (const [index, input] of data.entries()) {
        const result = vwap.add(input);
        expect(result?.toFixed(2)).toBe(expected[index]);
      }

      expect(vwap.getRequiredInputs()).toBe(1);
      expect(vwap.getResultOrThrow().toFixed(2)).toBe('9.18');
    });
  });
});

testIndicatorContract({
  create: () => new VWAP(),
  divergentInput: {close: 1_000, high: 1_000, low: 1_000, volume: 1_000},
  inputs: [
    {close: 9, high: 9, low: 9, volume: 100},
    {close: 11, high: 11, low: 11, volume: 110},
    {close: 7, high: 7, low: 7, volume: 80},
    {close: 10, high: 10, low: 10, volume: 120},
    {close: 8, high: 8, low: 8, volume: 90},
  ],
  // Averages over the whole session, so every further candle still moves it a little
  settlesSlowly: true,
});

describe('VWAP signal', () => {
  const risingCandles = Array.from({length: 80}, (_, i) => ({close: 100 + i, high: 101 + i, low: 99 + i}));
  const fallingCandles = Array.from({length: 80}, (_, i) => ({close: 200 - i, high: 201 - i, low: 199 - i}));
  const flatCandles = Array.from({length: 80}, () => ({close: 100, high: 101, low: 99}));

  it('returns UNKNOWN before the first result', () => {
    expect(new VWAP().getSignal().state).toBe(TradingSignal.UNKNOWN);
  });

  it('returns BULLISH in a rising market', () => {
    const indicator = new VWAP();

    for (const candle of risingCandles) {
      indicator.add({...candle, volume: 1_000});
    }

    expect(indicator.getSignal().state).toBe(TradingSignal.BULLISH);
  });

  it('returns BEARISH in a falling market', () => {
    const indicator = new VWAP();

    for (const candle of fallingCandles) {
      indicator.add({...candle, volume: 1_000});
    }

    expect(indicator.getSignal().state).toBe(TradingSignal.BEARISH);
  });

  it('returns SIDEWAYS in a flat market', () => {
    const indicator = new VWAP();

    for (const candle of flatCandles) {
      indicator.add({...candle, volume: 1_000});
    }

    expect(indicator.getSignal().state).toBe(TradingSignal.SIDEWAYS);
  });
});
