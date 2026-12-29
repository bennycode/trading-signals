import Big from 'big.js';
import {OrderType, type FeeRate} from '../Broker.js';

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
 * US equities are commission-free. SEC and FINRA TAF charges still apply to sales but do
 * not fit a per-leg rate, so they are left out.
 *
 * @see https://files.alpaca.markets/disclosures/library/BrokFeeSched.pdf
 */
export const ALPACA_STOCK_FEE_RATES: FeeRate = {
  [OrderType.LIMIT]: new Big(0),
  [OrderType.MARKET]: new Big(0),
};

/**
 * Default trading rules for crypto pairs on Alpaca.
 * Use `getTradingRules()` with a live connection for pair-specific values.
 *
 * @see https://docs.alpaca.markets/docs/crypto-trading-1#minimum-order-size
 */
export const ALPACA_CRYPTO_TRADING_RULES = {
  base_increment: '0.0001',
  base_max_size: Number.MAX_SAFE_INTEGER.toString(),
  base_min_size: '0.0001',
  counter_increment: '0.01',
  counter_min_size: '1',
};

/**
 * Default trading rules for non-crypto (fractional/notional) assets on Alpaca.
 * Notional and quantity fields can take up to 9 decimal places. Alpaca defines no
 * minimum quantity (only a ~$1 notional floor: "buy as little as $1 worth of shares"),
 * so `base_min_size` is set to the smallest placeable order: one `base_increment`.
 *
 * @see https://docs.alpaca.markets/docs/fractional-trading#supported-order-types
 */
export const ALPACA_FRACTIONAL_TRADING_RULES = {
  base_increment: '0.000000001',
  base_max_size: Number.MAX_SAFE_INTEGER.toString(),
  /** Alpaca defines only a $1 notional floor, not a quantity minimum, so the smallest placeable order is one increment */
  base_min_size: '0.000000001',
  counter_increment: '0.01',
  counter_min_size: '1',
};
