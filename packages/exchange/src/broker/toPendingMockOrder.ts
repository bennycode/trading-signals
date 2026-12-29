import {
  OrderType,
  type OrderOptions,
  type PendingLimitOrder,
  type PendingMarketOrder,
  type PendingOrder,
  type PendingStopOrder,
} from './Broker.js';
import type {MockOrderTerms} from './mockOrderTerms.js';
import type {TradingPair} from './TradingPair.js';

export function toPendingMockOrder(
  id: string,
  pair: TradingPair,
  options: OrderOptions,
  {limitPrice, size, stopPrice}: MockOrderTerms
): PendingOrder {
  const base = {
    ...(options.clientOrderId === undefined ? {} : {clientOrderId: options.clientOrderId}),
    id,
    pair,
    side: options.side,
    size: size.toFixed(),
  };
  if (options.type === OrderType.LIMIT && limitPrice) {
    const pending: PendingLimitOrder = {...base, price: limitPrice.toFixed(), type: OrderType.LIMIT};
    return pending;
  }
  if (options.type === OrderType.STOP && stopPrice) {
    const pending: PendingStopOrder = {...base, stopPrice: stopPrice.toFixed(), type: OrderType.STOP};
    return pending;
  }

  const pending: PendingMarketOrder = {
    ...base,
    sizeInCounter: options.type === OrderType.MARKET && options.sizeInCounter,
    type: OrderType.MARKET,
  };
  return pending;
}
