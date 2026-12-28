import {testIndicatorContract} from '../../fixtures/testIndicatorContract.js';
import {StochasticOscillator} from './StochasticOscillator.js';
import {TradingSignal} from '../../base/index.js';
import candles from '../../fixtures/STOCH/candles.json' with {type: 'json'};

describe('StochasticOscillator', () => {
  it.each([1, 5] as const)(
    'reports the first complete reading with a %K slowing period of %i',
    {tags: ['regression']},
    kSlowingPeriod => {
      const stoch = new StochasticOscillator({dPeriod: 3, kPeriod: 5, kSlowingPeriod});
      const required = stoch.getRequiredInputs();

      stoch.updates(candles.slice(0, required - 1));
      expect(stoch.isStable).toBe(false);
      expect(stoch.add(candles[required - 1])).not.toBeNull();
    }
  );

  describe('update', () => {
    it('calculates the StochasticOscillator', {tags: ['tulipindicators']}, () => {
      /*
       * Test data verified with:
       * https://tulipindicators.org/stoch
       */
      const stochKs = ['77.39', '83.13', '84.87', '88.36', '95.25', '96.74', '91.09'] as const;
      const stochDs = ['75.70', '78.01', '81.79', '85.45', '89.49', '93.45', '94.36'] as const;

      const stoch = new StochasticOscillator({dPeriod: 3, kPeriod: 5, kSlowingPeriod: 3});
      const offset = stoch.getRequiredInputs() - 1;

      candles.forEach((candle, i) => {
        const stochResult = stoch.add(candle);
        if (stoch.isStable && stochResult) {
          const stochD = stochDs[i - offset];
          const stochK = stochKs[i - offset];
          expect(stochResult.stochD.toFixed(2)).toEqual(stochD);
          expect(stochResult.stochK.toFixed(2)).toEqual(stochK);
        }
      });

      expect(stoch.isStable).toBe(true);
      expect(stoch.getRequiredInputs()).toBe(9);
      expect(stoch.getResultOrThrow().stochK.toFixed(2)).toBe('91.09');
    });

    /*
     * Hand-derived: with a slowing period of 1, %k equals the raw close position in the 2-candle range.
     * Candle 2 closes at the very top (%k = 100), candle 3 at the very bottom (%k = 0), so
     * %d = (100 + 0) / 2 = 50 and %j = 3 × 0 - 2 × 50 = -100, escaping the 0-100 range.
     */
    it('projects the divergence between %k and %d as the %j line', () => {
      const stoch = new StochasticOscillator({dPeriod: 2, kPeriod: 2, kSlowingPeriod: 1});

      stoch.add({close: 5, high: 10, low: 0});
      stoch.add({close: 10, high: 10, low: 0});

      const result = stoch.add({close: 0, high: 10, low: 0});

      expect(result?.stochK).toBe(0);
      expect(result?.stochD).toBe(50);
      expect(result?.stochJ).toBe(-100);
    });
  });

  describe('replace', () => {
    it('replaces the most recently added value', () => {
      const stoch = new StochasticOscillator({dPeriod: 3, kPeriod: 5, kSlowingPeriod: 3});

      // Add enough data to make it stable
      for (let i = 0; i < 9; i++) {
        stoch.add({close: 50 + i, high: 100, low: 10});
      }

      const originalValue = {close: 80, high: 100, low: 10} as const;
      const replacedValue = {close: 30, high: 100, low: 10} as const;

      // Add a value
      const originalResult = stoch.add(originalValue);

      // Replace it with a different value
      const replacedResult = stoch.replace(replacedValue);

      // Results should be different since we replaced with a different value
      expect(replacedResult?.stochK).not.toBe(originalResult?.stochK);

      // Test restoration
      const restoredResult = stoch.replace(originalValue);

      expect(restoredResult?.stochK).toBe(originalResult?.stochK);
    });
  });

  describe('getResultOrThrow', () => {
    it('prevents division by zero errors when highest high and lowest low have the same value', () => {
      const stoch = new StochasticOscillator({dPeriod: 3, kPeriod: 5, kSlowingPeriod: 3});
      stoch.updates(
        [
          {close: 100, high: 100, low: 100},
          {close: 100, high: 100, low: 100},
          {close: 100, high: 100, low: 100},
          {close: 100, high: 100, low: 100},
          {close: 100, high: 100, low: 100},
          {close: 100, high: 100, low: 100},
          {close: 100, high: 100, low: 100},
          {close: 100, high: 100, low: 100},
        ],
        false
      );
      const result = stoch.add({close: 100, high: 100, low: 100});
      expect(result?.stochK.toFixed(2)).toBe('0.00');
      expect(result?.stochD.toFixed(2)).toBe('0.00');
    });
  });

  describe('getSignal', () => {
    it('returns UNKNOWN when there is no result', () => {
      const stoch = new StochasticOscillator({dPeriod: 3, kPeriod: 5, kSlowingPeriod: 3});
      const signal = stoch.getSignal();
      expect(signal.state).toBe(TradingSignal.UNKNOWN);
    });

    it('respects custom overbought and oversold thresholds', () => {
      const sensitiveBull = new StochasticOscillator({dPeriod: 3, kPeriod: 5, kSlowingPeriod: 3}, {overbought: 40});
      const sensitiveBear = new StochasticOscillator({dPeriod: 3, kPeriod: 5, kSlowingPeriod: 3}, {oversold: 50});

      for (let i = 0; i < 9; i++) {
        sensitiveBull.add({close: 50, high: 100, low: 10});
        sensitiveBear.add({close: 50, high: 100, low: 10});
      }

      expect(sensitiveBull.getResultOrThrow().stochK.toFixed(2)).toBe('44.44');
      expect(sensitiveBull.getSignal().state).toBe(TradingSignal.BULLISH);
      expect(sensitiveBear.getSignal().state).toBe(TradingSignal.BEARISH);
    });

    it('returns OVERSOLD when stochK <= 20', () => {
      const stoch = new StochasticOscillator({dPeriod: 3, kPeriod: 5, kSlowingPeriod: 3});
      // Build data that creates oversold condition
      for (let i = 0; i < 9; i++) {
        stoch.add({close: 20, high: 100, low: 10});
      }
      const signal = stoch.getSignal();
      expect(signal.state).toBe(TradingSignal.BEARISH);
      expect(stoch.getResultOrThrow().stochK).toBeLessThanOrEqual(20);
    });

    it('returns OVERBOUGHT when stochK >= 80', () => {
      const stoch = new StochasticOscillator({dPeriod: 3, kPeriod: 5, kSlowingPeriod: 3});
      // Build data that creates overbought condition
      for (let i = 0; i < 9; i++) {
        stoch.add({close: 95, high: 100, low: 10});
      }
      const signal = stoch.getSignal();
      expect(signal.state).toBe(TradingSignal.BULLISH);
      expect(stoch.getResultOrThrow().stochK).toBeGreaterThanOrEqual(80);
    });

    it('returns NEUTRAL when stochK is between 20 and 80', () => {
      const stoch = new StochasticOscillator({dPeriod: 3, kPeriod: 5, kSlowingPeriod: 3});
      // Build data that creates neutral condition
      for (let i = 0; i < 9; i++) {
        stoch.add({close: 50, high: 100, low: 10});
      }
      const signal = stoch.getSignal();
      expect(signal.state).toBe(TradingSignal.SIDEWAYS);
      const result = stoch.getResultOrThrow();
      expect(result.stochK).toBeGreaterThan(20);
      expect(result.stochK).toBeLessThan(80);
    });
  });
});

testIndicatorContract({
  create: () => new StochasticOscillator({dPeriod: 3, kPeriod: 5, kSlowingPeriod: 3}),
  divergentInput: {close: 95, high: 100, low: 10},
  inputs: [
    {close: 50, high: 100, low: 10},
    {close: 51, high: 100, low: 10},
    {close: 52, high: 100, low: 10},
    {close: 53, high: 100, low: 10},
    {close: 54, high: 100, low: 10},
    {close: 55, high: 100, low: 10},
    {close: 56, high: 100, low: 10},
    {close: 57, high: 100, low: 10},
    {close: 58, high: 100, low: 10},
    {close: 59, high: 100, low: 10},
  ],
});
