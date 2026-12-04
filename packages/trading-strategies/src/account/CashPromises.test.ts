import Big from 'big.js';
import {describe, expect, it} from 'vitest';
import {CashPromises} from './CashPromises.js';

describe('CashPromises', () => {
  it('keeps a promise until it is settled, once', () => {
    const promises = new CashPromises();
    const released: string[] = [];
    promises.keep('a', new Big(100), () => released.push('a'));

    promises.settle('a');
    promises.settle('a');

    expect(released).toEqual(['a']);
    expect(promises.amountOf('a').toFixed()).toBe('0');
  });

  it('replaces a promise kept under the same id rather than adding a second', () => {
    const promises = new CashPromises();
    const released: string[] = [];
    promises.keep('a', new Big(100), () => released.push('first'));

    promises.keep('a', new Big(80), () => released.push('resend'));

    expect(released, 'the first attempt gives way to its resend').toEqual(['first']);
    expect(promises.amountOf('a').toFixed()).toBe('80');
  });
});
