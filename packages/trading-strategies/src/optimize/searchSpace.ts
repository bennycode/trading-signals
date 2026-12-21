import Big from 'big.js';
import {z} from 'zod';

/**
 * How one setting is searched: evenly spaced steps from `min` to `max`, the values listed by hand,
 * or `'each'` option the schema allows (an enum's members, or both booleans).
 */
export type DimensionSpec = {max: number; min: number; step: number} | {values: readonly unknown[]} | 'each';

export type SearchSpec<Settings> = {[Name in keyof Settings & string]?: DimensionSpec};

export type Candidate = Record<string, unknown>;

/** One searched setting. Values are computed by index, so a long range costs nothing until it is drawn from. */
export interface Dimension {
  name: string;
  size: number;
  valueAt: (index: number) => unknown;
}

type JsonSchema = z.core.JSONSchema.JSONSchema;

/**
 * The settings a schema declares, also in its `allOf`/`anyOf`/`oneOf` branches (`BuyOnceSchema`
 * intersects its fields with a union of sizing options). Only a first guess at each setting's type:
 * every candidate is still parsed by the full schema before it runs.
 */
function settingsOf(node: JsonSchema, settings = new Map<string, JsonSchema>()): Map<string, JsonSchema> {
  for (const branch of [...(node.allOf ?? []), ...(node.anyOf ?? []), ...(node.oneOf ?? [])]) {
    settingsOf(branch, settings);
  }
  for (const [name, property] of Object.entries(node.properties ?? {})) {
    // A branch that forbids a setting (`never`) says nothing about the values it takes.
    if (typeof property === 'boolean' || property.not) {
      continue;
    }
    const known = settings.get(name);
    const choices = known?.enum && property.enum ? [...new Set([...known.enum, ...property.enum])] : undefined;
    settings.set(name, choices ? {...known, enum: choices} : (known ?? property));
  }
  return settings;
}

function dimensionOf(name: string, property: JsonSchema, spec: DimensionSpec): Dimension {
  if (spec === 'each' || 'values' in spec) {
    const values = spec === 'each' ? (property.type === 'boolean' ? [false, true] : property.enum) : spec.values;
    if (!values?.length) {
      throw new Error(`"${name}" has no values to search: list some, or give it a range if it is not an enum`);
    }
    return {name, size: values.length, valueAt: index => values[index]};
  }
  const {max, min, step} = spec;
  // Amounts such as `stopLossPct` are numeric strings, so they are stepped as numbers and written back as text.
  const asText = property.type === 'string';
  if (property.enum || property.type === 'boolean' || (asText && !property.pattern)) {
    throw new Error(`"${name}" is not numeric, list its values instead of a range`);
  }
  if (!(step > 0) || min > max) {
    throw new Error(`"${name}" needs a positive step and a min no greater than its max`);
  }
  return {
    name,
    // Big.js counts decimal steps exactly, so rounding can neither drop `max` nor step past it.
    size: new Big(max).minus(min).div(step).round(0, Big.roundDown).toNumber() + 1,
    valueAt: index => {
      const value = new Big(min).plus(new Big(step).mul(index));
      return asText ? value.toFixed() : value.toNumber();
    },
  };
}

/** Turns the settings to search into the values each one takes, read from the strategy's config schema. */
export function deriveParameterSpace<Schema extends z.ZodType>(
  schema: Schema,
  search: SearchSpec<z.input<Schema>>
): Dimension[] {
  const settings = settingsOf(z.toJSONSchema(schema, {io: 'input', unrepresentable: 'any'}));
  const specs: Partial<Record<string, DimensionSpec>> = search;
  return Object.entries(specs).flatMap(([name, spec]) => {
    const property = settings.get(name);
    if (property === undefined) {
      throw new Error(`"${name}" is not a setting of this strategy`);
    }
    return spec === undefined ? [] : [dimensionOf(name, property, spec)];
  });
}

export function countCombinations(space: readonly Dimension[]): number {
  return space.reduce((count, dimension) => count * dimension.size, 1);
}

function candidateAt(space: readonly Dimension[], indices: readonly number[]): Candidate {
  return Object.fromEntries(space.map((dimension, at) => [dimension.name, dimension.valueAt(indices[at] ?? 0)]));
}

/** Every combination, the last dimension changing fastest. Check {@link countCombinations} first. */
export function gridSearch(space: readonly Dimension[]): Candidate[] {
  return Array.from({length: countCombinations(space)}, (_, combination) => {
    const indices = [...space].reverse().map(dimension => {
      const index = combination % dimension.size;
      combination = Math.floor(combination / dimension.size);
      return index;
    });
    return candidateAt(space, indices.reverse());
  });
}

/** Mulberry32. `Math.random` cannot be seeded, and a search that cannot be repeated cannot be compared. */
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
 * Distinct combinations drawn at random, the same ones for the same seed. Asking for more samples
 * than the space holds returns the whole space in random order.
 * ponytail: one 32-bit draw per index, so a range longer than 2^32 is only sampled on a coarse grid.
 */
export function randomSearch(space: readonly Dimension[], {samples, seed}: {samples: number; seed: number}) {
  const random = seededRandom(seed);
  const drawn = new Map<string, Candidate>();
  while (drawn.size < Math.min(samples, countCombinations(space))) {
    const indices = space.map(dimension => Math.floor(random() * dimension.size));
    drawn.set(indices.join(), candidateAt(space, indices));
  }
  return [...drawn.values()];
}
