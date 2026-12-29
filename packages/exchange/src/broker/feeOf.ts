import type Big from 'big.js';
import {chargedAs, type FeeRate} from './brokerTypes.js';
import type {OrderType} from './orderEnums.js';

/** One order's fee at published rates: a share of its notional, plus the conversion rate where one applies. */
export function feeOf(rates: FeeRate, orderType: OrderType, notional: Big) {
  const commission = notional.times(rates[chargedAs(orderType)]);
  const currencyConversion = notional.times(rates.CURRENCY_CONVERSION_FEE ?? 0);
  return {commission, currencyConversion, total: commission.plus(currencyConversion)};
}
