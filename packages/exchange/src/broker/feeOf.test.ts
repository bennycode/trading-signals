import Big from 'big.js';
import {expect, it} from 'vitest';
import {feeOf} from './feeOf.js';
import {OrderType} from './orderEnums.js';

it('adds the currency conversion to the commission', () => {
  const rates = {CURRENCY_CONVERSION_FEE: new Big('0.0015'), LIMIT: new Big('0.001'), MARKET: new Big('0.002')};

  expect(feeOf(rates, OrderType.MARKET, new Big(1_000)).total.toFixed()).toBe('3.5');
});
