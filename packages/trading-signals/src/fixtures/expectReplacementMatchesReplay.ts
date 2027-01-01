import {expect} from 'vitest';
import type {TechnicalIndicator} from '../base/Indicator.js';
import {NotEnoughDataError} from '../error/NotEnoughDataError.js';

export type ContractIndicator<Input> = TechnicalIndicator<unknown, Input, object> & {
  getSignal?(): {hasChanged: boolean; state: unknown};
};

export type IndicatorContractOptions<Input> = {
  /** Creates a fresh instance of the indicator under test */
  create: () => ContractIndicator<Input>;
  /** Provisional input to correct with a value from the expected series */
  divergentInput: Input;
  /** Set for indicators that wait for a price event, which makes their declared warm-up a lower bound */
  isEventBased?: boolean;
  /** Set for indicators whose reading approaches its final value over thousands of flat inputs instead of reaching it */
  settlesSlowly?: boolean;
  /** Expected series, including any inputs following the correction */
  inputs: readonly Input[];
};

export function observation<Input>(indicator: ContractIndicator<Input>, update: unknown) {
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
