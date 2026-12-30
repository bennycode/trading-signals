import Big from 'big.js';
import {chargedAs, OrderSide, OrderType, type FeeRate, type Fill} from '../Broker.js';
import type {TradingPair} from '../TradingPair.js';

/**
 * Charged on the credited asset. Assumes 30-day volume tier 1.
 *
 * @see https://docs.alpaca.markets/docs/crypto-fees
 * @see https://files.alpaca.markets/disclosures/library/BrokFeeSched.pdf
 */
export const ALPACA_CRYPTO_FEE_RATES: FeeRate = {
  [OrderType.LIMIT]: new Big(0.0015),
  [OrderType.MARKET]: new Big(0.0025),
};

/**
 * What a filled crypto order cost, worked out from the published rates.
 *
 * Alpaca leaves the fee off the order. It books it as an account activity of its own, which can
 * appear days later and does not name the order it belongs to.
 *
 * ponytail: Alpaca rounds up each partial execution and this only the total, so an order filled in
 * several parts can be one unit of the last decimal short per part. Sum its `FILL` activities if
 * that ever matters.
 */
export function alpacaCryptoFee(
  pair: TradingPair,
  fill: Pick<Fill, 'price' | 'side' | 'size'>,
  orderType: OrderType
): Pick<Fill, 'fee' | 'feeAsset'> {
  const isBuy = fill.side === OrderSide.BUY;
  const feeAsset = isBuy ? pair.base : pair.counter;
  const credited = isBuy ? new Big(fill.size) : new Big(fill.size).mul(fill.price);
  const decimals = feeAsset === 'USD' ? 2 : 9;

  return {
    fee: credited.mul(ALPACA_CRYPTO_FEE_RATES[chargedAs(orderType)]).round(decimals, Big.roundUp).toFixed(),
    feeAsset,
  };
}
