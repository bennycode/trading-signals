import {describe, expect, it} from 'vitest';
import type {Dimension} from './parameterSpace.js';
import {countCombinations, gridSearch, randomSearch} from './searchCandidates.js';

const dimension = (name: string, values: readonly unknown[]): Dimension => ({
  name,
  size: values.length,
  valueAt: index => values[index],
});

const space: Dimension[] = [
  dimension('fastPeriod', [5, 10]),
  dimension('slowPeriod', [20, 30, 40]),
  dimension('order', ['limit', 'market']),
];

const distinct = (candidates: Record<string, unknown>[]) =>
  new Set(candidates.map(candidate => JSON.stringify(candidate))).size;

describe('gridSearch', () => {
  it('builds every combination once, the last setting changing fastest', () => {
    const candidates = gridSearch(space);

    expect(candidates).toHaveLength(countCombinations(space));
    expect(candidates).toHaveLength(12);
    expect(candidates.slice(0, 3)).toStrictEqual([
      {fastPeriod: 5, order: 'limit', slowPeriod: 20},
      {fastPeriod: 5, order: 'market', slowPeriod: 20},
      {fastPeriod: 5, order: 'limit', slowPeriod: 30},
    ]);
    expect(candidates.at(-1)).toStrictEqual({fastPeriod: 10, order: 'market', slowPeriod: 40});
    expect(distinct(candidates), 'no combination repeats').toBe(12);
  });

  it('builds the base config alone when nothing is searched', () => {
    expect(gridSearch([]), 'one candidate: the base config itself').toStrictEqual([{}]);
  });
});

describe('randomSearch', () => {
  it('draws the same candidates for the same seed', () => {
    expect(randomSearch(space, {samples: 5, seed: 42})).toStrictEqual(randomSearch(space, {samples: 5, seed: 42}));
    expect(
      randomSearch(space, {samples: 5, seed: 42}),
      'another seed explores another part of the space'
    ).not.toStrictEqual(randomSearch(space, {samples: 5, seed: 7}));
  });

  it('draws distinct candidates from the values of the space', () => {
    const candidates = randomSearch(space, {samples: 8, seed: 1});

    expect(distinct(candidates)).toBe(8);
    for (const candidate of candidates) {
      expect([5, 10]).toContain(candidate.fastPeriod);
      expect([20, 30, 40]).toContain(candidate.slowPeriod);
      expect(['limit', 'market']).toContain(candidate.order);
    }
  });

  it('stops at the whole space when asked for more samples than it holds', () => {
    const candidates = randomSearch(space, {samples: 100, seed: 3});

    expect(candidates, 'every combination, each once').toHaveLength(12);
    expect(distinct(candidates)).toBe(12);
  });

  it('samples a range far too long to build', () => {
    const huge: Dimension = {name: 'period', size: 1e12, valueAt: index => index + 1};

    const candidates = randomSearch([huge], {samples: 5, seed: 9});

    expect(distinct(candidates)).toBe(5);
  });

  it('reaches indices past 2^32 of a range that long, the same ones for the same seed', () => {
    const huge: Dimension = {name: 'period', size: 2 ** 40, valueAt: index => index};

    const drawn = randomSearch([huge], {samples: 20, seed: 5}).map(candidate => Number(candidate.period));

    expect(
      drawn.some(index => index >= 2 ** 32 && index % 256 !== 0),
      'a single 32-bit draw stretched over 2^40 lands only on multiples of 256'
    ).toBe(true);
    expect(drawn.every(index => Number.isInteger(index) && index >= 0 && index < 2 ** 40)).toBe(true);
    expect(randomSearch([huge], {samples: 20, seed: 5}).map(candidate => Number(candidate.period))).toStrictEqual(
      drawn
    );
  });

  it('refuses a number of samples that is not a positive whole number', () => {
    expect(() => randomSearch(space, {samples: 2.5, seed: 1})).toThrow('a positive whole number of samples');
    expect(() => randomSearch(space, {samples: 0, seed: 1})).toThrow('a positive whole number of samples');
  });
});
