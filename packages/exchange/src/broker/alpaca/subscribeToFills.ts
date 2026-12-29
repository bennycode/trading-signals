import type {Fill} from '../Broker.js';
import {AlpacaBrokerMapper} from './AlpacaBrokerMapper.js';
import {subscribeToTradeUpdates} from './AlpacaTradingWebSocket.js';
import type {AlpacaTradingStreamCredentials} from './api/AlpacaTradingStream.js';
import {TradeUpdateEvent} from './api/schema/TradingStreamSchema.js';

/** The trade updates that complete an order, out of all the account's order events. */
export function subscribeToFills(credentials: AlpacaTradingStreamCredentials, listener: (fill: Fill) => void) {
  return subscribeToTradeUpdates(credentials, ({event, order}) => {
    if (event === TradeUpdateEvent.FILL) {
      const pair = AlpacaBrokerMapper.symbolToPair(order.symbol, order.asset_class);
      listener(AlpacaBrokerMapper.toFilledOrder(order, pair));
    }
  });
}
