import * as library from 'trading-signals';
import type {IndicatorInputShapes, IndicatorName, IndicatorParameter} from 'trading-signals';
import {ALIASES} from './aliases.js';
import {isConfig, validateArguments} from './validateArguments.js';

export interface Indicator {
  getRequiredInputs(): number;
  /** Which part of a candle the indicator consumes, as the library declares it. */
  inputShape?: IndicatorInputShapes;
  getResult(): unknown;
  getSignal?(): unknown;
  update(input: unknown, replace: boolean): unknown;
}

type IndicatorClass = new (...args: unknown[]) => Indicator;

const names = Object.keys(library.INDICATOR_PARAMETERS) as IndicatorName[];
const INDICATORS = new Map(names.map(name => [name, library[name] as IndicatorClass]));
const BY_LOWERCASE_NAME = new Map(Array.from(INDICATORS, ([name, value]) => [name.toLowerCase(), {name, value}]));
for (const [alias, name] of Object.entries(ALIASES)) {
  const value = INDICATORS.get(name);
  if (value) {
    BY_LOWERCASE_NAME.set(alias.toLowerCase(), {name, value});
  }
}
const ALIASES_BY_NAME = new Map(Object.entries(ALIASES).map(([alias, name]) => [name, alias.toLowerCase()]));

/**
 * Indicator names in alphabetical order, optionally narrowed by a substring. Sorted explicitly
 * rather than left to the order the exports are enumerated in: a module namespace hands them over
 * sorted, but a bundler's stand-in for one keeps the order they were declared in, and the command
 * should not print a different list depending on how its input was loaded.
 */
export function listIndicators(query = ''): string[] {
  const needle = query.toLowerCase();
  return Array.from(INDICATORS.keys())
    .filter(name => name.toLowerCase().includes(needle) || ALIASES_BY_NAME.get(name)?.includes(needle))
    .sort();
}

export function findIndicator(name: string) {
  const found = BY_LOWERCASE_NAME.get(name.toLowerCase());
  if (!found) {
    throw new Error(`Unknown indicator "${name}". Use list to see the available ones.`);
  }
  return found;
}

/*
 * A class such as WSMA is passed through. A nested instance such as EMA:12 uses the
 * same constructor validation as a top-level invocation and gets fresh state on every run.
 */
function parseArgument(argument: string): unknown {
  const colon = argument.indexOf(':');
  const head = colon < 0 ? argument : argument.slice(0, colon);
  const indicator = BY_LOWERCASE_NAME.get(head.toLowerCase());
  if (indicator) {
    if (colon < 0) {
      return indicator.value;
    }
    const tail = argument.slice(colon + 1);
    const args = tail.startsWith('{') ? [tail] : tail.split(',');
    return construct(indicator.name, indicator.value, args);
  }
  try {
    return JSON.parse(argument);
  } catch {
    throw new Error(`Cannot read the argument "${argument}". Pass a number, a JSON value, or an indicator name.`);
  }
}

function resolveNested(value: unknown, parameter?: IndicatorParameter): unknown {
  if (typeof value === 'string' && parameter?.kind === 'average') {
    return parseArgument(value);
  }
  if (parameter?.kind !== 'config' || !isConfig(value)) {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, field]) => [key, resolveNested(field, parameter.fields[key])])
  );
}

function construct(name: IndicatorName, IndicatorConstructor: IndicatorClass, args: string[]): Indicator {
  const parameters = library.INDICATOR_PARAMETERS[name];
  const values = args.map((arg, index) => resolveNested(parseArgument(arg), parameters[index]));
  validateArguments(name, parameters, values, args);
  const describe = `${name} cannot run with [${args.join(', ')}]`;
  let indicator: Indicator;
  let required: number;
  try {
    indicator = new IndicatorConstructor(...values);
    required = indicator.getRequiredInputs();
  } catch (error) {
    throw new Error(`${describe}: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!Number.isInteger(required) || required < 1) {
    throw new Error(
      `${describe}: they leave it needing "${required}" inputs. Check the arguments this indicator expects, such as an interval ("sma 20") or a config ("psar {\\"accelerationStep\\":0.02}").`
    );
  }
  return indicator;
}

export function createIndicator(name: string, args: string[]) {
  const found = findIndicator(name);
  return {indicator: construct(found.name, found.value, args), name: found.name};
}
