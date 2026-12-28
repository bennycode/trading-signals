import {AlpacaMarketData, type AlpacaMarketDataOptions} from './AlpacaMarketData.js';

export function getAlpacaMarketData(options: AlpacaMarketDataOptions) {
  return new AlpacaMarketData(options);
}
