import type {MarketDataSource} from '@typedtrader/market-data';
import {AlpacaBroker} from './AlpacaBroker.js';
import {AlpacaMarketData} from './AlpacaMarketData.js';

export function getAlpacaClient(options: {
  apiKey: string;
  apiSecret: string;
  usePaperTrading: boolean;
  /**
   * Optional market-data source. When omitted, an `AlpacaMarketData` is constructed from
   * the same credentials so the broker is fully usable on its own. Pass an existing source
   * (e.g. one already feeding another broker) to share connections.
   */
  marketData?: MarketDataSource | undefined;
}) {
  return new AlpacaBroker({...options, marketData: options.marketData ?? new AlpacaMarketData(options)});
}
