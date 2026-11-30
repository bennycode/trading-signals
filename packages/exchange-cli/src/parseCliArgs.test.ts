import {describe, expect, it} from 'vitest';
import {parseCliArgs} from './parseCliArgs.js';

function trail(...options: string[]) {
  return parseCliArgs(['trail', 'F', '--broker', 'alpaca', ...options]);
}

describe('--stop-limit-atr', () => {
  it('accepts zero, which puts the limit on the trigger itself', () => {
    const invocation = trail('--stop-limit-atr', '0');

    expect(
      'values' in invocation ? invocation.values.stopLimitAtr : undefined,
      'refusing zero leaves no way to ask for a stop that sells at its trigger or not at all'
    ).toBe('0');
  });

  it('refuses a negative distance, which would put the limit above the trigger', () => {
    expect(() => trail('--stop-limit-atr', '-1')).toThrow();
  });

  it('still refuses a zero trigger distance, which would place the stop on the latest high', () => {
    expect(() => trail('--stop-atr', '0')).toThrow();
  });
});
