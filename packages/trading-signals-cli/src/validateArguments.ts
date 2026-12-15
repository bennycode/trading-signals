import * as library from 'trading-signals';
import {BollingerBands, IndicatorInputShape, MovingAverage, type IndicatorParameter} from 'trading-signals';

type Fields = Readonly<Record<string, IndicatorParameter>>;

function example(fields: Fields) {
  return `{${Object.keys(fields)
    .map(field => `"${field}":…`)
    .join(', ')}}`;
}

export function isConfig(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype;
}

function checkConfig(subject: string, fields: Fields, value: Record<string, unknown>): void {
  const unknown = Object.keys(value).filter(key => !Object.hasOwn(fields, key));
  if (unknown.length) {
    throw new Error(
      `${subject} does not read ${unknown.map(key => `"${key}"`).join(', ')}. It expects ${example(fields)}.`
    );
  }
  for (const [key, parameter] of Object.entries(fields)) {
    const field = `${subject}'s "${key}"`;
    if (!Object.hasOwn(value, key)) {
      if (!parameter.optional) {
        throw new Error(`${field} is required.`);
      }
      continue;
    }
    checkValue(field, parameter, value[key]);
  }
}

function checkValue(subject: string, parameter: IndicatorParameter, value: unknown): void {
  switch (parameter.kind) {
    case 'config':
      if (!isConfig(value)) {
        throw new Error(`${subject} takes its settings in a config object, for example ${example(parameter.fields)}.`);
      }
      return checkConfig(subject, parameter.fields, value);
    case 'number':
      if (typeof value === 'number' && Number.isFinite(value)) {
        return;
      }
      break;
    case 'boolean':
      if (typeof value === 'boolean') {
        return;
      }
      break;
    case 'inputShape':
      if (value === IndicatorInputShape.PRICE || value === IndicatorInputShape.VOLUME) {
        return;
      }
      throw new Error(`${subject} must be "price" or "volume".`);
    case 'averageClass':
      if (parameter.names.some(name => value === library[name])) {
        return;
      }
      throw new Error(`${subject} expects a moving average class such as SMA.`);
    case 'average':
      if (
        value instanceof MovingAverage &&
        (!parameter.names || parameter.names.some(name => value instanceof library[name]))
      ) {
        return;
      }
      throw new Error(`${subject} expects a moving average instance such as EMA:12.`);
    case 'bands':
      if (value instanceof BollingerBands) {
        return;
      }
      throw new Error(`${subject} expects an instance such as BollingerBands:20,2.`);
  }
  throw new Error(`${subject} expects a ${parameter.kind}.`);
}

/** Validate the full argument tree before any indicator sees a candle. */
export function validateArguments(
  name: string,
  parameters: readonly IndicatorParameter[],
  values: unknown[],
  args: string[]
): void {
  const count = parameters.length;
  if (args.length > count) {
    const takes = count === 0 ? 'no arguments' : `${count} argument${count === 1 ? '' : 's'}`;
    const first = parameters[0];
    const hint = first?.kind === 'config' ? ` It expects one config object, for example ${example(first.fields)}.` : '';
    throw new Error(`${name} takes ${takes}, so "${args[count]}" would be ignored.${hint}`);
  }
  for (const [index, parameter] of parameters.entries()) {
    if (index >= args.length) {
      if (parameter.optional) {
        continue;
      }
      const hint =
        parameter.kind === 'config'
          ? `it needs a config object, for example ${example(parameter.fields)}.`
          : `argument ${index + 1} is required.`;
      throw new Error(`${name} cannot run with [${args.join(', ')}]: ${hint}`);
    }
    const value = values[index];
    if (parameter.kind === 'config' && !isConfig(value)) {
      const expected =
        args.length === 1
          ? 'takes its settings in a config object'
          : `expects a config object in position ${index + 1}`;
      throw new Error(`${name} ${expected}. Pass JSON such as ${example(parameter.fields)}.`);
    }
    if (parameter.kind !== 'config' && isConfig(value)) {
      throw new Error(`${name} never reads the argument in position ${index + 1} as a config object.`);
    }
    checkValue(parameter.kind === 'config' ? name : `${name} argument ${index + 1}`, parameter, value);
  }
}
