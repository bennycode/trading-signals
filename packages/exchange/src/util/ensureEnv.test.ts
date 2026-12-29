import {afterEach, describe, expect, it, vi} from 'vitest';
import {ensureEnv} from './ensureEnv.js';

describe('ensureEnv', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('returns the value of a variable that is set', () => {
    vi.stubEnv('ENSURE_ENV_TEST', 'secret');

    expect(ensureEnv('ENSURE_ENV_TEST')).toBe('secret');
  });

  it.each([undefined, ''])('names the variable when its value is %j', value => {
    vi.stubEnv('ENSURE_ENV_TEST', value);

    expect(() => ensureEnv('ENSURE_ENV_TEST')).toThrow('"ENSURE_ENV_TEST"');
  });
});
