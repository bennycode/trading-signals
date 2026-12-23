import type {Broker} from '../broker/Broker.js';
import type {CandleFeed} from '../broker/MarketDataSource.js';
import type {TradingPair} from '../broker/TradingPair.js';
import type {BrokerAction} from './BrokerAction.js';
import {previewOrder, submitOrder} from './orderActions.js';

export async function getQuote(broker: Broker & CandleFeed, pair: TradingPair) {
  const candle = await broker.getLatestCandle(pair, broker.getSmallestInterval());
  return {base: pair.base, counter: pair.counter, price: candle.close, time: candle.openTimeInISO};
}

/** Runs an action and answers with what can be written as JSON. */
export async function runBrokerAction(broker: Broker & CandleFeed, action: BrokerAction) {
  switch (action.action) {
    case 'balances':
      return broker.listBalances();
    case 'holdings':
      return broker.listHoldings();
    case 'quote':
      return getQuote(broker, action.pair);
    case 'candles':
      return broker.getRecentCandles(action.pair, action.count, action.interval);
    case 'orders':
      return action.pair ? broker.getOpenOrders(action.pair) : broker.listOpenOrders();
    case 'order.place':
      return (action.dryRun ? previewOrder : submitOrder)(broker, action.pair, action);
    case 'order.cancel':
      await broker.cancelOrderById(action.pair, action.orderId);
      return {cancelled: [action.orderId]};
  }
}
