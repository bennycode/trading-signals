import {expect, it} from 'vitest';
import {isPermanentLoginError} from './isPermanentLoginError.js';

it('gives up on refused credentials but not on a busy connection', () => {
  expect(isPermanentLoginError({code: 402})).toBe(true);
  expect(isPermanentLoginError({code: 406}), 'a connection limit clears by itself').toBe(false);
  expect(isPermanentLoginError(new Error('socket hang up'))).toBe(false);
});
