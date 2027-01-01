import {describe, expect, it} from 'vitest';
import type {OpenHighLowCloseVolume} from '../base/Candle.type.js';
import {IndicatorInputShape} from '../base/Indicator.js';
import {NotEnoughDataError} from '../error/NotEnoughDataError.js';
import {
  type ContractIndicator,
  expectReplacementMatchesReplay,
  type IndicatorContractOptions,
  observation,
} from './expectReplacementMatchesReplay.js';
import {CANDLES, PRICES, testIndicatorProperties} from './testIndicatorProperties.js';

type ShapedFactory = () => {inputShape: unknown};

/** Prices and volumes are both plain numbers. */
function takesNumbers(create: ShapedFactory): create is () => ContractIndicator<number> {
  const {inputShape} = create();

  return inputShape === IndicatorInputShape.PRICE || inputShape === IndicatorInputShape.VOLUME;
}

/** A full candle satisfies every indicator that reads only some of its fields. */
function takesCandles(create: ShapedFactory): create is () => ContractIndicator<OpenHighLowCloseVolume<number>> {
  return !takesNumbers(create);
}

/**
 * Below the declared warm-up there is no result. Correcting a provisional input must
 * match an add-only replay, both immediately and as more inputs arrive.
 */
export function testIndicatorContract<Input>({
  create,
  divergentInput,
  inputs,
  isEventBased = false,
  settlesSlowly = false,
}: IndicatorContractOptions<Input>) {
  if (takesNumbers(create)) {
    testIndicatorProperties(create, PRICES, settlesSlowly);
  }

  if (takesCandles(create)) {
    testIndicatorProperties(create, CANDLES, settlesSlowly);
  }

  describe('warm-up contract', () => {
    it('stays unstable and yields no result before the declared warm-up', () => {
      const indicator = create();
      const requiredInputs = indicator.getRequiredInputs();

      expect(inputs.length, 'the contract inputs must cover the declared warm-up').toBeGreaterThanOrEqual(
        requiredInputs
      );

      const expectNoResult = (count: number) => {
        expect(indicator.isStable, `unstable after ${count} of ${requiredInputs} required inputs`).toBe(false);
        expect(indicator.getResult(), `no result after ${count} of ${requiredInputs} required inputs`).toBeNull();
        expect(() => indicator.getResultOrThrow()).toThrow(NotEnoughDataError);
      };

      expectNoResult(0);

      inputs.slice(0, requiredInputs - 1).forEach((input, index) => {
        indicator.add(input);
        expectNoResult(index + 1);
      });
    });

    it.skipIf(isEventBased)('yields the first result exactly at the declared warm-up', () => {
      const indicator = create();
      const requiredInputs = indicator.getRequiredInputs();

      indicator.updates(inputs.slice(0, requiredInputs));

      expect(indicator.isStable, `stable after ${requiredInputs} required inputs`).toBe(true);
      expect(indicator.getResult(), `a result after ${requiredInputs} required inputs`).not.toBeNull();
    });

    it('yields a result once the warm-up is complete', () => {
      const indicator = create();

      indicator.updates(inputs);

      expect(indicator.isStable, 'the contract inputs leave the indicator stable').toBe(true);
      expect(indicator.getResult(), 'a warmed-up indicator never yields undefined').not.toBeUndefined();
      expect(indicator.getResultOrThrow(), 'a stable indicator yields an actual result').not.toBeNull();
    });
  });

  describe('replace() contract', () => {
    it('matches replay through warm-up after correcting the first input', () => {
      expectReplacementMatchesReplay({create, divergentInput, inputs, replacementIndex: 0});
    });

    it('matches replay on the corrected result and subsequent updates', () => {
      expectReplacementMatchesReplay({
        create,
        divergentInput,
        inputs: [...inputs, ...inputs],
        replacementIndex: inputs.length - 1,
      });
    });

    it('changes nothing when the latest input is replaced with itself', () => {
      const indicator = create();
      const last = inputs[inputs.length - 1];

      indicator.updates(inputs.slice(0, -1));
      const expected = observation(indicator, indicator.add(last));
      const stateBefore = indicator.getState();

      expect(observation(indicator, indicator.replace(last))).toEqual(expected);
      expect(indicator.getState(), 'replacing the latest input with itself is a no-op').toEqual(stateBefore);
    });

    it('reproduces the state of an add-only series after replacing a divergent input', () => {
      const reference = create();
      const replaced = create();

      reference.updates(inputs);
      replaced.updates([...inputs.slice(0, -1), divergentInput]);

      expect(replaced.getState(), 'the divergent input leads to a different state').not.toEqual(reference.getState());

      replaced.replace(inputs[inputs.length - 1]);

      expect(replaced.getState(), 'a replacement reproduces the add-only series').toEqual(reference.getState());
    });
  });
}
