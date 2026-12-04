import {describe, expect, it} from 'vitest';
import {CashPromises} from './CashPromises.js';

function counted() {
  const released: string[] = [];
  return {release: (name: string) => () => released.push(name), released};
}

describe('CashPromises', () => {
  it('keeps a promise until its order fills', () => {
    const promises = new CashPromises();
    const {release, released} = counted();
    promises.keep('a', release('a'), 'order-1');

    promises.filled('order-2');
    expect(released, 'another order filling changes nothing').toEqual([]);
    promises.filled('order-1');

    expect(released).toEqual(['a']);
    expect(promises.has('a')).toBe(false);
  });

  it('settles a promise whose fill was heard before the order was known', () => {
    const promises = new CashPromises();
    const {release, released} = counted();
    promises.filled('order-1');

    promises.keep('a', release('a'));
    promises.link('a', 'order-1');

    expect(released, 'a market buy can fill before its placement is answered').toEqual(['a']);
  });

  it('replaces a promise kept under the same id rather than adding a second', () => {
    const promises = new CashPromises();
    const {release, released} = counted();
    promises.keep('a', release('first'));

    promises.keep('a', release('resend'));

    expect(released, 'the first attempt gives way to its resend').toEqual(['first']);
    expect(promises.has('a')).toBe(true);
  });
});
