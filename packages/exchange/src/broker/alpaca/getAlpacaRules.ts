import type {TradingPair} from '@typedtrader/market-data';
import type {FeeRate, TradingRules} from '../Broker.js';
import {AlpacaBroker} from './AlpacaBroker.js';
import {getAlpacaClient} from './getAlpacaClient.js';

export interface AlpacaRules {
  feeRates: FeeRate;
  tradingRules: TradingRules;
}

/**
 * Returns Alpaca fee rates and trading rules for a given trading pair.
 *
 * Uses live values when `options` (API credentials) are provided, otherwise uses default values.
 */
export async function getAlpacaRules(
  pair: TradingPair,
  options?: {apiKey: string; apiSecret: string; usePaperTrading: boolean}
): Promise<AlpacaRules> {
  if (options) {
    const exchange = getAlpacaClient(options);
    const [feeRates, tradingRules] = await Promise.all([exchange.getFeeRates(pair), exchange.getTradingRules(pair)]);
    return {feeRates, tradingRules};
  }

  return {
    feeRates: AlpacaBroker.DEFAULT_CRYPTO_FEE_RATES,
    tradingRules: {
      ...AlpacaBroker.DEFAULT_CRYPTO_TRADING_RULES,
      pair,
    },
  };
}
