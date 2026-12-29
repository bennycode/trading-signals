import Big from 'big.js';
import {InvalidArgumentError} from 'commander';
import {parse} from 'ms';
import type {BrokerKey} from './cliBroker.js';
import {CalendarDaySchema, type CalendarDay} from './cliHealth.js';

export function brokerName(value: string): BrokerKey {
  const key = value.toLowerCase();
  if (key === 'alpaca' || key === 'ibkr' || key === 'trading212') {
    return key;
  }
  throw new InvalidArgumentError('Choose alpaca, ibkr or trading212.');
}

export function positiveInt(value: string): number {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number <= 0) {
    throw new InvalidArgumentError('Use a positive integer.');
  }
  return number;
}

export function positiveDuration(value: string): number {
  const duration = parse(value);
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new InvalidArgumentError('Use a positive duration, e.g. 1m or 5s.');
  }
  return duration;
}

/**
 * A calendar day, which is as precise as a daily card can be read: the bar of that session is the
 * last one on it, whatever hour the broker stamps the bar with.
 */
export function calendarDay(value: string): CalendarDay {
  const day = CalendarDaySchema.safeParse(value);

  if (!day.success) {
    throw new InvalidArgumentError('Use a calendar day, e.g. 2026-11-20.');
  }

  return day.data;
}

export function positiveDecimal(value: string): string {
  try {
    if (new Big(value).gt(0)) {
      return value;
    }
  } catch {
    // Report the CLI argument rather than big.js internals.
  }
  throw new InvalidArgumentError('Use a positive decimal.');
}

/**
 * Zero is a distance somebody may mean. It puts a stop's limit on the trigger itself, which refuses
 * every fill below it: the triggered order sells at the trigger or does not sell at all.
 */
export function unsignedDecimal(value: string): string {
  try {
    if (new Big(value).gte(0)) {
      return value;
    }
  } catch {
    // Report the CLI argument rather than big.js internals.
  }
  throw new InvalidArgumentError('Use zero or a positive decimal.');
}
