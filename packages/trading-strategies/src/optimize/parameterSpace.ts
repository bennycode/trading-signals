import Big from 'big.js';
import {z} from 'zod';

/**
 * How one setting is searched: evenly spaced steps between two bounds, the values listed by hand,
 * or `'each'` option the schema allows (an enum's members, or both booleans). A bound left out is
 * read from the schema, which only works where the schema sets an inclusive one. A setting that is
 * an object itself can only be searched as a list of whole objects.
 */
export type DimensionSpec = {max?: number; min?: number; step: number} | {values: readonly unknown[]} | 'each';

export type SearchSpec<Settings> = {[Name in keyof Settings & string]?: DimensionSpec};

/** One searched setting. Values are computed by index, so a long range costs nothing until it is drawn from. */
export interface Dimension {
  name: string;
  size: number;
  valueAt: (index: number) => unknown;
}

type JsonSchema = z.core.JSONSchema.JSONSchema;

/** A value written the same way whatever order its keys were given in, to tell duplicates apart structurally. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(canonical).join(',')}]`;
  }
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value).sort(([one], [other]) => one.localeCompare(other));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? String(value);
}

function listed(name: string, values: readonly unknown[]): Pick<Dimension, 'size' | 'valueAt'> {
  if (values.length === 0) {
    throw new Error(`"${name}" has an empty list of values, so no candidate could be built`);
  }
  // A value listed twice would be run twice, and drawn twice as often by a random search.
  if (new Set(values.map(canonical)).size !== values.length) {
    throw new Error(`"${name}" lists the same value more than once`);
  }
  return {size: values.length, valueAt: index => values[index]};
}

/**
 * A bound Zod writes for every integer (`Number.MAX_SAFE_INTEGER`) only says "fits a double". Taken
 * as a search bound it would ask for quadrillions of candidates, so it counts as no bound at all.
 */
function boundOf(value: number | undefined): number | undefined {
  return value !== undefined && Math.abs(value) < Number.MAX_SAFE_INTEGER ? value : undefined;
}

function eachOf(name: string, property: JsonSchema): Pick<Dimension, 'size' | 'valueAt'> {
  if (property.enum) {
    return listed(name, property.enum);
  }
  if (property.type === 'boolean') {
    return listed(name, [false, true]);
  }
  throw new Error(`"${name}" has no fixed set of options to search, give it a range or a list of values`);
}

function decimalsOf(value: number): number {
  return new Big(value).toFixed().split('.')[1]?.length ?? 0;
}

/**
 * The number of steps from `min` that stay within `max`. Counted on integers scaled up by the
 * decimals the three numbers carry, so the count is exact: rounding can neither drop `max` nor
 * step past it.
 */
function stepsWithin(name: string, {max, min, step}: {max: number; min: number; step: number}): number {
  const scale = new Big(10).pow(Math.max(decimalsOf(min), decimalsOf(max), decimalsOf(step)));
  const scaled = [min, max, step].map(value => new Big(value).mul(scale).toNumber());
  /*
   * Past 2^53 neighbouring steps can round to the same double, and once a number's own rounding
   * error reaches the step, so can two steps of a decimal range. Either would run one config twice.
   */
  const distinct = Math.max(Math.abs(min), Math.abs(max)) * Number.EPSILON < step;
  const [scaledMin = 0, scaledMax = 0, scaledStep = 1] = scaled;
  if (!scaled.every(Number.isSafeInteger) || !distinct) {
    throw new Error(`"${name}" from ${min} to ${max} by ${step} has steps that JS numbers cannot tell apart`);
  }
  return Number((BigInt(scaledMax) - BigInt(scaledMin)) / BigInt(scaledStep)) + 1;
}

function isNumberSchema(property: JsonSchema): boolean {
  return property.type === 'number' || property.type === 'integer';
}

function rangeOf(
  name: string,
  property: JsonSchema,
  spec: {max?: number; min?: number; step: number}
): Pick<Dimension, 'size' | 'valueAt'> {
  const isNumber = isNumberSchema(property);
  // Amounts such as `stopLossPct` are numeric strings, so they are stepped as numbers and written back as text.
  const isNumericString = property.type === 'string' && property.pattern !== undefined;
  if (!isNumber && !isNumericString) {
    throw new Error(`"${name}" is not numeric, list its values instead of a range`);
  }
  const min = spec.min ?? boundOf(property.minimum);
  const max = spec.max ?? boundOf(property.maximum);
  if (min === undefined || max === undefined) {
    throw new Error(`"${name}" needs a min and a max, the schema does not bound it on both sides`);
  }
  if (!(spec.step > 0) || min > max) {
    throw new Error(`"${name}" needs a positive step and a min no greater than its max`);
  }
  if (property.type === 'integer' && !(Number.isInteger(min) && Number.isInteger(spec.step))) {
    throw new Error(`"${name}" is an integer, so its min and step have to be integers`);
  }
  return {
    size: stepsWithin(name, {max, min, step: spec.step}),
    valueAt: index => {
      const value = new Big(min).plus(new Big(spec.step).mul(index));
      return isNumber ? value.toNumber() : value.toFixed();
    },
  };
}

function dimensionOf(name: string, property: JsonSchema, spec: DimensionSpec): Pick<Dimension, 'size' | 'valueAt'> {
  if (spec === 'each') {
    return eachOf(name, property);
  }
  if ('values' in spec) {
    return listed(name, spec.values);
  }
  return rangeOf(name, property, spec);
}

function mergeSettings(one: JsonSchema, other: JsonSchema, intersection: boolean): JsonSchema {
  if (one.enum && other.enum) {
    const choices = new Set(other.enum);
    return {
      ...one,
      enum: intersection ? one.enum.filter(value => choices.has(value)) : [...new Set([...one.enum, ...other.enum])],
    };
  }
  if (!isNumberSchema(one) || !isNumberSchema(other)) {
    return one;
  }
  // Intersections tighten bounds. Unions span both ranges and let the full schema reject gaps.
  const lower = intersection ? Math.max : Math.min;
  const upper = intersection ? Math.min : Math.max;
  const integer = intersection
    ? one.type === 'integer' || other.type === 'integer'
    : one.type === 'integer' && other.type === 'integer';
  return {
    maximum: upper(one.maximum ?? Infinity, other.maximum ?? Infinity),
    minimum: lower(one.minimum ?? -Infinity, other.minimum ?? -Infinity),
    type: integer ? 'integer' : 'number',
  };
}

// Zod can express a union or intersection on the whole config or on a single setting.
function collectSettings(node: JsonSchema, settings: Map<string, JsonSchema>, field?: string): void {
  const branches = node.allOf ?? node.anyOf ?? node.oneOf;
  if (branches) {
    for (const branch of branches) {
      const nested = new Map<string, JsonSchema>();
      collectSettings(branch, nested, field);
      for (const [name, property] of nested) {
        const known = settings.get(name);
        settings.set(name, known === undefined ? property : mergeSettings(known, property, node.allOf !== undefined));
      }
    }
    return;
  }
  if (field !== undefined) {
    // A branch that forbids a setting (`never`) says nothing about the values it takes.
    if (node.not === undefined) {
      settings.set(field, node);
    }
    return;
  }
  for (const [name, property] of Object.entries(node.properties ?? {})) {
    if (typeof property !== 'boolean') {
      collectSettings(property, settings, name);
    }
  }
}

/**
 * The settings a schema declares, also when it is composed: `BuyOnceSchema` intersects its fields
 * with a union of sizing options. Only a first guess at a setting's type, which is all a search
 * needs to build its values: each candidate is still parsed by the full schema before it runs.
 */
export function settingsOf(schema: z.ZodType): Map<string, JsonSchema> {
  const settings = new Map<string, JsonSchema>();
  collectSettings(z.toJSONSchema(schema, {io: 'input', unrepresentable: 'any'}), settings);
  return settings;
}

/**
 * Turns the settings to search into the values each one takes, read from the strategy's own config
 * schema: its types say which settings can be stepped and its enums list their own options. The
 * schema's refinements are not checked here; a combination that breaks one is skipped later.
 */
export function deriveParameterSpace<Schema extends z.ZodType>(
  schema: Schema,
  search: SearchSpec<z.input<Schema>>
): Dimension[] {
  const settings = settingsOf(schema);
  const specs: Partial<Record<string, DimensionSpec>> = search;
  return Object.entries(specs).flatMap(([name, spec]) => {
    if (spec === undefined) {
      return [];
    }
    const property = settings.get(name);
    if (property === undefined) {
      throw new Error(`"${name}" is not a setting of this strategy`);
    }
    return [{name, ...dimensionOf(name, property, spec)}];
  });
}
