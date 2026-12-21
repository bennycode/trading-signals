import {describe, expect, it} from 'vitest';
import {z} from 'zod';
import {BuyOnceSchema} from '../strategy-buy-once/buyOnce.js';
import {MultiIndicatorConfluenceSchema} from '../strategy-multi-indicator-confluence/multiIndicatorConfluence.js';
import {SmaCrossoverSchema} from '../strategy-sma-crossover/smaCrossover.js';
import {
  countCombinations,
  deriveParameterSpace,
  gridSearch,
  randomSearch,
  type Candidate,
  type Dimension,
} from './searchSpace.js';

const valuesOf = (dimension: Dimension | undefined) =>
  Array.from({length: dimension?.size ?? 0}, (_, index) => dimension?.valueAt(index));

const distinct = (candidates: Candidate[]) => new Set(candidates.map(candidate => JSON.stringify(candidate))).size;

describe('deriveParameterSpace', () => {
  it('steps an integer setting between its bounds', () => {
    const [fastPeriod] = deriveParameterSpace(SmaCrossoverSchema, {fastPeriod: {max: 15, min: 5, step: 5}});

    expect(fastPeriod?.name).toBe('fastPeriod');
    expect(valuesOf(fastPeriod)).toStrictEqual([5, 10, 15]);
  });

  it('counts decimal steps exactly, neither dropping the max nor stepping past it', () => {
    const steps = (min: number, max: number, step: number) =>
      valuesOf(
        deriveParameterSpace(MultiIndicatorConfluenceSchema, {bollingerDeviationMultiplier: {max, min, step}})[0]
      );

    expect(steps(0.1, 0.3, 0.1), '0.1 + 0.2 has to land on 0.3 for the max to be included').toStrictEqual([
      0.1, 0.2, 0.3,
    ]);
    expect(steps(0, 0.99, 0.33)).toStrictEqual([0, 0.33, 0.66, 0.99]);
    expect(steps(1, 2, 0.3), 'a max off the grid is not reached').toStrictEqual([1, 1.3, 1.6, 1.9]);
  });

  it('computes a long range by index instead of building it', () => {
    const [period] = deriveParameterSpace(SmaCrossoverSchema, {fastPeriod: {max: 1e12, min: 1, step: 1}});

    expect(period?.size).toBe(1e12);
    expect(period?.valueAt(1e12 - 1), 'the last step lands on the max').toBe(1e12);
  });

  it('writes a numeric string setting back as text', () => {
    const space = deriveParameterSpace(MultiIndicatorConfluenceSchema, {stopLossPct: {max: 2, min: 1, step: 0.5}});

    expect(valuesOf(space[0]), 'the schema only accepts amounts as strings').toStrictEqual(['1', '1.5', '2']);
  });

  it('enumerates every option of an enum and both booleans, merged across union branches', () => {
    const schema = z.object({extendedHours: z.boolean(), order: z.enum(['limit', 'market'])});
    const union = z.union([
      z.object({mode: z.enum(['limit', 'market'])}),
      z.object({mode: z.enum(['market', 'stop'])}),
    ]);

    expect(deriveParameterSpace(schema, {extendedHours: 'each', order: 'each'}).map(valuesOf)).toStrictEqual([
      [false, true],
      ['limit', 'market'],
    ]);
    expect(valuesOf(deriveParameterSpace(union, {mode: 'each'})[0])).toStrictEqual(['limit', 'market', 'stop']);
  });

  it('finds the settings of a schema composed of an intersection and a union', () => {
    const space = deriveParameterSpace(BuyOnceSchema, {buyAt: {values: ['95']}, spend: {max: 200, min: 100, step: 50}});

    expect(space.map(valuesOf), 'the first sizing branch forbids `spend`, a later one allows it').toStrictEqual([
      ['95'],
      ['100', '150', '200'],
    ]);
  });

  it('refuses a search it cannot build', () => {
    const unknown: Record<string, {values: number[]}> = {fastPeriodd: {values: [1]}};

    expect(() => deriveParameterSpace(SmaCrossoverSchema, unknown)).toThrow('"fastPeriodd" is not a setting');
    expect(() => deriveParameterSpace(SmaCrossoverSchema, {fastTimeframe: {max: 5, min: 1, step: 1}})).toThrow(
      '"fastTimeframe" is not numeric'
    );
    expect(() => deriveParameterSpace(SmaCrossoverSchema, {fastPeriod: 'each'})).toThrow('no values to search');
    expect(() => deriveParameterSpace(SmaCrossoverSchema, {fastPeriod: {max: 1, min: 10, step: 1}})).toThrow(
      'a min no greater than its max'
    );
    expect(() => deriveParameterSpace(SmaCrossoverSchema, {fastPeriod: {values: []}})).toThrow('no values to search');
  });
});

const dimension = (name: string, values: unknown[]): Dimension => ({
  name,
  size: values.length,
  valueAt: index => values[index],
});
const space = [
  dimension('fastPeriod', [5, 10]),
  dimension('slowPeriod', [20, 30, 40]),
  dimension('order', ['limit', 'market']),
];

describe('gridSearch', () => {
  it('builds every combination once, the last setting changing fastest', () => {
    const candidates = gridSearch(space);

    expect(candidates).toHaveLength(countCombinations(space));
    expect(candidates.slice(0, 3)).toStrictEqual([
      {fastPeriod: 5, order: 'limit', slowPeriod: 20},
      {fastPeriod: 5, order: 'market', slowPeriod: 20},
      {fastPeriod: 5, order: 'limit', slowPeriod: 30},
    ]);
    expect(candidates.at(-1)).toStrictEqual({fastPeriod: 10, order: 'market', slowPeriod: 40});
    expect(distinct(candidates)).toBe(12);
    expect(gridSearch([]), 'one candidate: the base config itself').toStrictEqual([{}]);
  });
});

describe('randomSearch', () => {
  it('draws the same distinct candidates for the same seed', () => {
    const drawn = randomSearch(space, {samples: 5, seed: 42});

    expect(drawn).toStrictEqual(randomSearch(space, {samples: 5, seed: 42}));
    expect(drawn).not.toStrictEqual(randomSearch(space, {samples: 5, seed: 7}));
    expect(distinct(drawn)).toBe(5);
  });

  it('stops at the whole space when asked for more samples than it holds', () => {
    expect(distinct(randomSearch(space, {samples: 100, seed: 3}))).toBe(12);
  });

  it('samples a range far too long to build', () => {
    const huge: Dimension = {name: 'period', size: 1e12, valueAt: index => index + 1};

    expect(distinct(randomSearch([huge], {samples: 5, seed: 9}))).toBe(5);
  });
});
