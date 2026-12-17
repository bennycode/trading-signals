import type {Dimension} from './parameterSpace.js';

export type Candidate = Record<string, unknown>;

export function countCombinations(space: readonly Dimension[]): number {
  return space.reduce((count, dimension) => count * dimension.size, 1);
}

function candidateAt(space: readonly Dimension[], indices: readonly number[]): Candidate {
  return Object.fromEntries(
    space.map((dimension, position) => [dimension.name, dimension.valueAt(indices[position] ?? 0)])
  );
}

/**
 * Every combination, the last dimension changing fastest, so the order is the same on every run.
 * It builds them all, so check {@link countCombinations} first when the ranges are not known.
 */
export function gridSearch(space: readonly Dimension[]): Candidate[] {
  const total = countCombinations(space);
  return Array.from({length: total}, (_, combination) => {
    let rest = combination;
    const indices = new Array<number>(space.length);
    for (let position = space.length - 1; position >= 0; position--) {
      const size = space[position]?.size ?? 1;
      indices[position] = rest % size;
      rest = Math.floor(rest / size);
    }
    return candidateAt(space, indices);
  });
}

/**
 * Mulberry32: a 32-bit generator that is small enough to keep here and good enough to spread
 * samples. `Math.random` cannot be seeded, and a search that cannot be repeated cannot be compared.
 */
function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/**
 * A whole number below `size`, uniformly. One 32-bit draw cannot reach most of a range longer than
 * 2^32, so two are joined into 53 bits, and a draw from the uneven remainder at the top is drawn
 * again rather than folded back onto the low indices.
 */
function randomIndex(random: () => number, size: number): number {
  const limit = Math.floor(2 ** 53 / size) * size;
  for (;;) {
    const draw = Math.floor(random() * 2 ** 21) * 2 ** 32 + Math.floor(random() * 2 ** 32);
    if (draw < limit) {
      return draw % size;
    }
  }
}

/**
 * Distinct combinations drawn at random, the same ones for the same seed. Only the drawn ones are
 * built, so a space far larger than the samples costs nothing. Asking for more samples than the
 * space holds returns the whole space, as a grid search would, but in random order.
 */
export function randomSearch(
  space: readonly Dimension[],
  {samples, seed}: {samples: number; seed: number}
): Candidate[] {
  if (!Number.isSafeInteger(samples) || samples < 1) {
    throw new Error(`A random search needs a positive whole number of samples, not ${samples}`);
  }
  const random = seededRandom(seed);
  const wanted = Math.min(samples, countCombinations(space));
  const drawn = new Map<string, Candidate>();
  while (drawn.size < wanted) {
    const indices = space.map(dimension => randomIndex(random, dimension.size));
    const key = indices.join(',');
    if (!drawn.has(key)) {
      drawn.set(key, candidateAt(space, indices));
    }
  }
  return [...drawn.values()];
}
