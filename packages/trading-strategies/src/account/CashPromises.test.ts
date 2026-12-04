import Big from 'big.js';
import {describe, expect, it} from 'vitest';
import {CashPromises} from './CashPromises.js';

describe('CashPromises', () => {
  it('keeps a promise until it is settled, once', () => {
    const promises = new CashPromises();
    const released: string[] = [];
    promises.add('a', new Big(100), () => released.push('a'));

    promises.settle('a');
    promises.settle('a');

    expect(released).toEqual(['a']);
    expect(promises.amountOf('a').toFixed()).toBe('0');
  });

  it("adds a resend's cash to its first attempt's, and settles both together", () => {
    const promises = new CashPromises();
    const released: string[] = [];
    promises.add('a', new Big(100), () => released.push('first'));

    promises.add('a', new Big(20), () => released.push('resend'));
    const promised = promises.amountOf('a').toFixed();
    promises.settle('a');

    expect(promised, 'either attempt may land, so both are covered').toBe('120');
    expect(released).toEqual(['first', 'resend']);
  });
});
