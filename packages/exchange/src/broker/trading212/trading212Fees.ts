import Big from 'big.js';
import {OrderType, type FeeRate} from '../Broker.js';
import type {TradingPair} from '../TradingPair.js';

/**
 * Trading212 charges 0% commission on equity trades. Currency-conversion fees apply on
 * trades whose instrument currency differs from the account currency — `getFeeRates`
 * surfaces those as `CURRENCY_CONVERSION_FEE` so strategies can subtract them up front.
 *
 * @see https://helpcentre.trading212.com/hc/en-us/articles/360008842317
 */
export const TRADING212_FEE_RATES: FeeRate = {
  [OrderType.LIMIT]: new Big(0),
  [OrderType.MARKET]: new Big(0),
};

/**
 * Trading212's documented rate for currency-conversion fees on cross-currency trades
 * (~0.15% per leg). The actual amount on each fill comes back via
 * `fill.walletImpact.taxes[].quantity` and may vary slightly with the FX rate of the day.
 *
 * @see https://helpcentre.trading212.com/hc/en-us/articles/360008842317
 */
export const CURRENCY_CONVERSION_FEE_RATE = new Big(0.0015);

export function trading212FeeRates(accountCurrency: string, pair: TradingPair): FeeRate {
  /*
   * Compared against the primary currency on purpose, even though a Trading212 Invest account
   * can hold wallets in other currencies. Picking the wallet an order spends is an in-app
   * feature: neither order endpoint takes a currency, so an order placed through the API always
   * settles from the primary currency and always converts. A USD wallet sitting in a EUR account
   * does not change that.
   */
  const isCrossCurrency = accountCurrency !== pair.counter;
  return {
    ...TRADING212_FEE_RATES,
    ...(isCrossCurrency && {CURRENCY_CONVERSION_FEE: CURRENCY_CONVERSION_FEE_RATE}),
  };
}
