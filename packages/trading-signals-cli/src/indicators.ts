import * as library from 'trading-signals';
import type {IndicatorInputShapes} from 'trading-signals';
import {ALIASES} from './aliases.js';

export interface Indicator {
  getRequiredInputs(): number;
  /** Which part of a candle the indicator consumes, as the library declares it. */
  inputShape?: IndicatorInputShapes;
  getResult(): unknown;
  getSignal?(): unknown;
  update(input: unknown, replace: boolean): unknown;
}

type IndicatorClass = new (...args: unknown[]) => Indicator;

/*
 * Indicators are discovered from the package's own exports instead of being listed here, so a new
 * indicator in `trading-signals` is available on the command line without a change in this package.
 * Abstract base classes drop out on their own: their `update` stays abstract, so it never lands on
 * the prototype.
 */
function isIndicatorClass(value: unknown): value is IndicatorClass {
  if (typeof value !== 'function') {
    return false;
  }
  const prototype: unknown = Reflect.get(value, 'prototype');
  if (prototype === null || typeof prototype !== 'object') {
    return false;
  }
  const update: unknown = Reflect.get(prototype, 'update');
  return typeof update === 'function';
}

/**
 * `Period` tracks the highest and lowest value of a window. It is a building block the indicators
 * use, not a technical indicator itself, and it is concrete enough to pass for one.
 */
const HELPERS: ReadonlySet<string> = new Set(['Period']);

function collectIndicators() {
  const indicators = new Map<string, IndicatorClass>();
  for (const [name, value] of Object.entries(library)) {
    if (isIndicatorClass(value) && !HELPERS.has(name)) {
      indicators.set(name, value);
    }
  }
  return indicators;
}

const INDICATORS = collectIndicators();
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

/**
 * Turns one command-line argument into a constructor argument:
 *
 * - `WSMA` (an indicator name) becomes the class itself, for arguments like ATR's smoothing indicator
 * - `EMA:12` becomes `new EMA(12)`, for arguments like MACD's three moving averages
 * - everything else is read as JSON (`14`, `{"baseInterval":26}`)
 *
 * No indicator takes a plain string, so an argument that is none of the three is rejected instead
 * of being handed over: constructors accept it silently and then report nonsense.
 */
export function parseArgument(argument: string): unknown {
  const [head = argument, tail] = argument.split(':', 2);
  const indicator = BY_LOWERCASE_NAME.get(head.toLowerCase());
  if (indicator) {
    return tail === undefined ? indicator.value : new indicator.value(...tail.split(',').map(parseArgument));
  }
  try {
    return JSON.parse(argument);
  } catch {
    throw new Error(`Cannot read the argument "${argument}". Pass a number, a JSON value, or an indicator name.`);
  }
}
