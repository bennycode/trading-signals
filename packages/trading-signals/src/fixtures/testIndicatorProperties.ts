import * as fc from 'fast-check';
import {describe, expect, it} from 'vitest';
import type {OpenHighLowCloseVolume} from '../base/Candle.type.js';
import {type ContractIndicator, expectReplacementMatchesReplay} from './expectReplacementMatchesReplay.js';

type Candle = OpenHighLowCloseVolume<number>;

/** A fixed seed keeps CI reproducible: a red run points to a code change, never to an unlucky draw. */
export const PROPERTY_OPTIONS = {numRuns: 100, seed: 42};

/** Long enough for every exponential average in the library to shrink down to rounding residue */
const FLAT_STRETCH = 1_500;

const price = fc.oneof(
  {arbitrary: fc.integer({max: 100_000, min: 1}).map(cents => cents / 100), weight: 4},
  {arbitrary: fc.constantFrom(0.01, 1, 100, 100_000), weight: 1}
);

const volume = fc.oneof(fc.constant(0), fc.integer({max: 1_000_000, min: 1}));

const candle = fc
  .record({close: price, open: price, otherHigh: price, otherLow: price, volume})
  .map(({close, open, otherHigh, otherLow, volume}): Candle => ({
    close,
    high: Math.max(close, open, otherHigh, otherLow),
    low: Math.min(close, open, otherHigh, otherLow),
    open,
    volume,
  }));

/** Repeats each value a few times, because flat stretches are where divisions by zero hide. */
function seriesOf<Input>(input: fc.Arbitrary<Input>) {
  return fc
    .array(fc.tuple(input, fc.integer({max: 12, min: 1})), {maxLength: 14, minLength: 2})
    .map(stretches => stretches.flatMap(([value, length]) => Array.from({length}, () => value)));
}

function flatCandle({close}: Candle): Candle {
  return {close, high: close, low: close, open: close, volume: 100};
}

/** Every price, candle series and the way each of them goes flat */
export const PRICES = {input: price, series: seriesOf(price), toFlat: (value: number) => value};
export const CANDLES = {input: candle, series: seriesOf(candle), toFlat: flatCandle};

/** Results are a single number or an object of (nested) numbers and labels. */
function numbersOf(result: unknown): number[] {
  if (typeof result === 'number') {
    return [result];
  }

  return typeof result === 'object' && result !== null ? Object.values(result).flatMap(numbersOf) : [];
}

export function expectFiniteReadings<Input>(indicator: ContractIndicator<Input>, series: readonly Input[]) {
  for (const input of series) {
    indicator.add(input);
    expect(numbersOf(indicator.getResult()).every(Number.isFinite), 'every reading is a finite number').toBe(true);
  }
}

/** Once nothing moves anymore, a reading that keeps changing is made of rounding errors. */
export function expectSettledReadings<Input>(
  indicator: ContractIndicator<Input>,
  series: readonly Input[],
  flatInput: Input
) {
  expectFiniteReadings(indicator, series);

  for (let i = 0; i < FLAT_STRETCH; i++) {
    indicator.add(flatInput);
  }

  const settled = numbersOf(indicator.getResult());

  // Two more inputs, so that a reading which flips back and forth cannot pass
  for (let i = 0; i < 2; i++) {
    indicator.add(flatInput);

    for (const [index, reading] of numbersOf(indicator.getResult()).entries()) {
      const tolerance = 1e-6 * Math.max(1, Math.abs(settled[index]));

      expect(Math.abs(reading - settled[index]), 'the reading stands still in a flat market').toBeLessThanOrEqual(
        tolerance
      );
    }
  }
}

/** Runs the indicator through random series, so that it has to cope with inputs nobody thought of. */
export function testIndicatorProperties<Input>(
  create: () => ContractIndicator<Input>,
  {input, series, toFlat}: {input: fc.Arbitrary<Input>; series: fc.Arbitrary<Input[]>; toFlat: (input: Input) => Input},
  settlesSlowly: boolean
) {
  describe('properties for random inputs', () => {
    it('yields finite readings', async () => {
      await fc.assert(
        fc.property(series, inputs => expectFiniteReadings(create(), inputs)),
        PROPERTY_OPTIONS
      );
    });

    it.skipIf(settlesSlowly)('settles once the market goes flat', async () => {
      await fc.assert(
        fc.property(series, inputs => expectSettledReadings(create(), inputs, toFlat(inputs[inputs.length - 1]))),
        {...PROPERTY_OPTIONS, numRuns: 20}
      );
    });

    it('matches replay after a replacement', async () => {
      await fc.assert(
        fc.property(series, input, fc.nat(), (inputs, divergentInput, position) =>
          expectReplacementMatchesReplay({
            create,
            divergentInput,
            inputs,
            replacementIndex: position % inputs.length,
          })
        ),
        PROPERTY_OPTIONS
      );
    });
  });
}
