import {describe, expect, it} from 'vitest';
import type {TechnicalIndicator} from '../base/Indicator.js';
import {NotEnoughDataError} from '../error/NotEnoughDataError.js';

type ContractIndicator<Input> = TechnicalIndicator<unknown, Input, object> & {
  getSignal?(): {hasChanged: boolean; state: unknown};
};

type IndicatorContractOptions<Input> = {
  /** Creates a fresh instance of the indicator under test */
  create: () => ContractIndicator<Input>;
  /** Provisional input to correct with a value from the expected series */
  divergentInput: Input;
  /** Set for indicators that wait for a price event, which makes their declared warm-up a lower bound */
  isEventBased?: boolean;
  /** Expected series, including any inputs following the correction */
  inputs: readonly Input[];
};

function observation<Input>(indicator: ContractIndicator<Input>, update: unknown) {
  const {isStable} = indicator;
  const result = indicator.getResult();

  if (isStable) {
    expect(indicator.getResultOrThrow()).toEqual(result);
  } else {
    expect(() => indicator.getResultOrThrow()).toThrow(NotEnoughDataError);
  }

  return {
    isStable,
    result,
    signal: indicator.getSignal?.(),
    update,
  };
}

/**
 * Compare the correction with a fresh add-only replay. A private window or signal line
 * can diverge without changing getState(), sometimes only showing up on a later update.
 */
export function expectReplacementMatchesReplay<Input>({
  create,
  divergentInput,
  inputs,
  replacementIndex,
}: IndicatorContractOptions<Input> & {replacementIndex: number}) {
  const replay = create();
  const corrected = create();

  for (const input of inputs.slice(0, replacementIndex)) {
    replay.add(input);
    corrected.add(input);
  }

  const original = observation(corrected, corrected.add(divergentInput));
  const input = inputs[replacementIndex];
  const expected = observation(replay, replay.add(input));

  expect(observation(corrected, corrected.replace(input)), 'first correction').toEqual(expected);
  expect(observation(corrected, corrected.replace(divergentInput)), 'restoring the provisional input').toEqual(
    original
  );
  expect(observation(corrected, corrected.replace(input)), 'repeated correction').toEqual(expected);

  for (const [offset, next] of inputs.slice(replacementIndex + 1).entries()) {
    expect(observation(corrected, corrected.add(next)), `after ${offset + 1} more inputs`).toEqual(
      observation(replay, replay.add(next))
    );
  }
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
}: IndicatorContractOptions<Input>) {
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

      for (const input of inputs) {
        indicator.add(input);
      }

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

      for (const input of inputs) {
        reference.add(input);
      }

      const replaced = create();

      for (const input of inputs.slice(0, -1)) {
        replaced.add(input);
      }

      replaced.add(divergentInput);

      expect(replaced.getState(), 'the divergent input leads to a different state').not.toEqual(reference.getState());

      replaced.replace(inputs[inputs.length - 1]);

      expect(replaced.getState(), 'a replacement reproduces the add-only series').toEqual(reference.getState());
    });
  });
}
