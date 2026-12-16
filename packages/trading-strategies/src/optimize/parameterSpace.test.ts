import {describe, expect, it} from 'vitest';
import {z} from 'zod';
import * as exported from '../index.js';
import {BuyOnceSchema} from '../strategy-buy-once/buyOnce.js';
import {MultiIndicatorConfluenceSchema} from '../strategy-multi-indicator-confluence/multiIndicatorConfluence.js';
import {SmaCrossoverSchema} from '../strategy-sma-crossover/smaCrossover.js';
import {deriveParameterSpace, settingsOf, type Dimension} from './parameterSpace.js';

const valuesOf = (dimension: Dimension | undefined) =>
  Array.from({length: dimension?.size ?? 0}, (_, index) => dimension?.valueAt(index));

describe('deriveParameterSpace', () => {
  it('steps an integer setting between the bounds it is given', () => {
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
    expect(steps(0, 1, 0.1)).toHaveLength(11);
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

  it('enumerates every option of an enum and both booleans', () => {
    const schema = z.object({extendedHours: z.boolean(), order: z.enum(['limit', 'market'])});

    const space = deriveParameterSpace(schema, {extendedHours: 'each', order: 'each'});

    expect(space.map(valuesOf)).toStrictEqual([
      [false, true],
      ['limit', 'market'],
    ]);
  });

  it('takes the values listed by hand as they are', () => {
    const space = deriveParameterSpace(SmaCrossoverSchema, {fastTimeframe: {values: ['1m', '5m']}});

    expect(valuesOf(space[0])).toStrictEqual(['1m', '5m']);
  });

  it('reads a bound the caller left out from the schema', () => {
    const space = deriveParameterSpace(MultiIndicatorConfluenceSchema, {rsiOverbought: {min: 90, step: 5}});

    expect(valuesOf(space[0]), 'the schema caps the RSI at 100').toStrictEqual([90, 95, 100]);
  });

  it('refuses to read an integer bound that only says the number fits a double', () => {
    expect(
      () => deriveParameterSpace(SmaCrossoverSchema, {fastPeriod: {min: 1, step: 1}}),
      'stepping to Number.MAX_SAFE_INTEGER would be a search nobody meant'
    ).toThrow('"fastPeriod" needs a min and a max');
  });

  it('leaves out the settings it was not asked to search', () => {
    const space = deriveParameterSpace(SmaCrossoverSchema, {slowPeriod: {values: [20]}});

    expect(space.map(dimension => dimension.name)).toStrictEqual(['slowPeriod']);
  });

  it('finds the settings of a schema composed of an intersection and a union', () => {
    const space = deriveParameterSpace(BuyOnceSchema, {buyAt: {values: ['95']}, spend: {max: 200, min: 100, step: 50}});

    expect(space.map(valuesOf), 'the first sizing branch forbids `spend`, a later one allows it').toStrictEqual([
      ['95'],
      ['100', '150', '200'],
    ]);
  });

  it('offers every choice any branch of a union allows', () => {
    const schema = z.union([
      z.object({mode: z.enum(['limit', 'market'])}),
      z.object({mode: z.enum(['market', 'stop'])}),
    ]);

    expect(valuesOf(deriveParameterSpace(schema, {mode: 'each'})[0])).toStrictEqual(['limit', 'market', 'stop']);
  });

  it('searches both ends of a union and leaves gaps to the full schema check', () => {
    const schema = z.union([z.object({period: z.int().min(5).max(6)}), z.object({period: z.int().min(0).max(1)})]);

    const periods = valuesOf(deriveParameterSpace(schema, {period: {step: 1}})[0]);
    expect(periods.filter(period => schema.safeParse({period}).success)).toStrictEqual([0, 1, 5, 6]);
  });

  it('allows fractional steps when one alternative of a setting accepts them', () => {
    const schema = z.object({offset: z.union([z.int().min(1).max(2), z.number().min(2.5).max(3)])});

    expect(valuesOf(deriveParameterSpace(schema, {offset: {step: 0.5}})[0])).toStrictEqual([1, 1.5, 2, 2.5, 3]);
  });

  it('requires an explicit upper bound if any union branch omits it', () => {
    const schema = z.union([z.object({n: z.number().min(1).max(2)}), z.object({n: z.number().min(3)})]);

    expect(() => deriveParameterSpace(schema, {n: {step: 1}})).toThrow('"n" needs a min and a max');
    expect(valuesOf(deriveParameterSpace(schema, {n: {max: 4, step: 1}})[0])).toStrictEqual([1, 2, 3, 4]);
  });

  it('combines intersecting bounds on the same field without widening either constraint', () => {
    const schema = z.intersection(
      z.object({n: z.number().min(2), period: z.int().min(1).max(5)}),
      z.object({n: z.number().max(4), period: z.number().min(3).max(8)})
    );

    expect(deriveParameterSpace(schema, {n: {step: 1}, period: {step: 1}}).map(valuesOf)).toStrictEqual([
      [2, 3, 4],
      [3, 4, 5],
    ]);
  });

  it('finds the settings of every schema the package exports', () => {
    const schemas = Object.entries(exported).flatMap(([name, value]: [string, unknown]) =>
      name.endsWith('Schema') && value instanceof z.ZodType ? [[name, value] as const] : []
    );

    for (const [name, schema] of schemas) {
      for (const setting of settingsOf(schema).keys()) {
        const search: Record<string, {values: unknown[]}> = {[setting]: {values: ['probe']}};
        expect(() => deriveParameterSpace(schema, search), `${name}.${setting}`).not.toThrow();
      }
    }
    expect(schemas.length, 'the strategies export their schemas').toBeGreaterThan(5);
    const protection = [
      'stopLossAtr',
      'stopLossAtrMultiple',
      'stopLossNominal',
      'stopLossOrder',
      'stopLossPct',
      'stopLossPrice',
      'takeProfitNominal',
      'takeProfitOrder',
      'takeProfitPct',
      'takeProfitPrice',
    ];
    const keysOf = (schema: z.ZodType) => [...settingsOf(schema).keys()].sort();
    expect(keysOf(exported.BuyOnceSchema)).toStrictEqual([...protection, 'buyAt', 'quantity', 'spend'].sort());
    expect(keysOf(exported.SmaCrossoverSchema)).toStrictEqual([
      'fastPeriod',
      'fastTimeframe',
      'slowPeriod',
      'slowTimeframe',
    ]);
    expect(keysOf(exported.TrailingStopSchema)).toStrictEqual([
      'exitOrder',
      'pivotPrice',
      'trailAtr',
      'trailAtrMultiple',
      'trailDownPct',
      'trailUpPct',
    ]);
  });

  it('refuses a search it cannot build', () => {
    expect(() => deriveParameterSpace(SmaCrossoverSchema, {fastTimeframe: {max: 5, min: 1, step: 1}})).toThrow(
      '"fastTimeframe" is not numeric'
    );
    expect(() => deriveParameterSpace(SmaCrossoverSchema, {fastPeriod: 'each'})).toThrow(
      '"fastPeriod" has no fixed set of options'
    );
    expect(() => deriveParameterSpace(SmaCrossoverSchema, {fastPeriod: {max: 10, min: 1, step: 0.5}})).toThrow(
      '"fastPeriod" is an integer'
    );
    expect(() => deriveParameterSpace(SmaCrossoverSchema, {fastPeriod: {max: 1, min: 10, step: 1}})).toThrow(
      'a min no greater than its max'
    );
    expect(() => deriveParameterSpace(SmaCrossoverSchema, {fastPeriod: {values: []}})).toThrow('empty list of values');
  });

  it('refuses a value listed twice, which would be run twice', () => {
    expect(() => deriveParameterSpace(SmaCrossoverSchema, {fastPeriod: {values: [1, 1]}})).toThrow(
      '"fastPeriod" lists the same value more than once'
    );
    const schema = z.object({window: z.object({from: z.number(), to: z.number()})});
    expect(
      () =>
        deriveParameterSpace(schema, {
          window: {
            values: [
              {from: 1, to: 2},
              Object.fromEntries([
                ['to', 2],
                ['from', 1],
              ]),
            ],
          },
        }),
      'the same object with its keys in another order'
    ).toThrow('"window" lists the same value more than once');
  });

  it('refuses a range whose steps JS numbers cannot tell apart', () => {
    expect(() => deriveParameterSpace(SmaCrossoverSchema, {fastPeriod: {max: 1e16 + 4, min: 1e16, step: 1}})).toThrow(
      '"fastPeriod" from 10000000000000000 to 10000000000000004 by 1 has steps that JS numbers cannot tell apart'
    );
    expect(
      () =>
        deriveParameterSpace(MultiIndicatorConfluenceSchema, {
          bollingerDeviationMultiplier: {max: 900_000_000_000_001, min: 900_000_000_000_000, step: 0.1},
        }),
      'near 9e14 doubles are an eighth apart, wider than the step'
    ).toThrow('cannot tell apart');
  });

  it('refuses a setting the strategy does not have', () => {
    const search: Record<string, {values: number[]}> = {fastPeriodd: {values: [1]}};

    expect(() => deriveParameterSpace(SmaCrossoverSchema, search)).toThrow('"fastPeriodd" is not a setting');
  });
});
