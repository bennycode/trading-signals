import type {TradingRules} from '../Broker.js';
import type {TradingPair} from '../TradingPair.js';
import {ALPACA_CRYPTO_TRADING_RULES, ALPACA_FRACTIONAL_TRADING_RULES} from './alpacaDefaults.js';
import {createAlpacaSymbol, isAlpacaCryptoSymbol} from './alpacaSymbol.js';
import type {AlpacaAPI} from './api/AlpacaAPI.js';

/**
 * Notes:
 * - For "USD" pairs, the minimum order size calculation is: 1/USD asset price.
 * - You can now buy as little as $1 worth of shares for over 2,000 US equities.
 *
 * @see https://docs.alpaca.markets/docs/fractional-trading
 * @see https://docs.alpaca.markets/docs/crypto-trading-1#minimum-order-size
 */
export async function readAlpacaTradingRules(api: AlpacaAPI, pair: TradingPair): Promise<TradingRules> {
  const isCrypto = await isAlpacaCryptoSymbol(api, pair);
  const symbol = createAlpacaSymbol(pair, isCrypto);
  const assetClass = isCrypto ? 'crypto' : 'us_equity';
  const assets = await api.getAssets({asset_class: assetClass});
  const asset = assets.find(a => a.symbol === symbol);

  if (!asset) {
    throw new Error(`Could not find trading rules for symbol "${symbol}" of asset class "${assetClass}".`);
  }

  if (asset.class !== 'crypto') {
    // Alpaca names a stock by its ticker alone and trades it in dollars, whatever the pair says.
    if (pair.counter !== 'USD') {
      throw new Error(`Alpaca trades "${pair.base}" in USD, not "${pair.counter}".`);
    }
    return {...ALPACA_FRACTIONAL_TRADING_RULES, pair};
  }

  const defaults = ALPACA_CRYPTO_TRADING_RULES;
  return {
    base_increment: asset.min_trade_increment || defaults.base_increment,
    base_max_size: Number.MAX_SAFE_INTEGER.toString(),
    base_min_size: asset.min_order_size || defaults.base_min_size,
    counter_increment: asset.price_increment || defaults.counter_increment,
    counter_min_size: pair.counter === 'USD' ? '1' : '0',
    pair,
  };
}
