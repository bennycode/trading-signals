import type {MarketDataSource} from '@typedtrader/market-data';
import {Trading212Broker} from './Trading212Broker.js';

export function getTrading212Client(options: {
  apiKey: string;
  apiSecret: string;
  usePaperTrading: boolean;
  marketData: MarketDataSource;
}): Trading212Broker {
  return new Trading212Broker(options);
}
