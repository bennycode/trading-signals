import {AmbiguousOrderError} from '../AmbiguousOrderError.js';
import type {TradingPair} from '../TradingPair.js';
import {
  OrderType,
  type LimitOrderOptions,
  type MarketOrderOptions,
  type OrderOptions,
  type PendingLimitOrder,
  type PendingMarketOrder,
  type PendingOrder,
  type PendingStopLimitOrder,
  type PendingStopOrder,
  type StopLimitOrderOptions,
  type StopOrderOptions,
} from '../Broker.js';
import type {Order} from './api/schema/OrderSchema.js';

/** An incomplete acknowledgement still names a real order. A replacement could duplicate it. */
function incompleteOrder(order: Order, field: string) {
  return new AmbiguousOrderError({
    cause: new Error(`Trading212 omitted ${field} from the order response.`),
    operation: `Trading212 order ${order.id} for ${order.ticker}`,
  });
}

export function toPendingOrder(order: Order, pair: TradingPair, options: LimitOrderOptions): PendingLimitOrder;
export function toPendingOrder(order: Order, pair: TradingPair, options: MarketOrderOptions): PendingMarketOrder;
export function toPendingOrder(order: Order, pair: TradingPair, options: StopOrderOptions): PendingStopOrder;
export function toPendingOrder(order: Order, pair: TradingPair, options: StopLimitOrderOptions): PendingStopLimitOrder;
export function toPendingOrder(order: Order, pair: TradingPair, options: OrderOptions): PendingOrder {
  /*
   * We only ever place QUANTITY-strategy orders, so `quantity` is always populated on
   * the response. Never fall back to `value` — that's notional, not base quantity, and
   * would corrupt the neutral `PendingOrder.size` (which is interpreted in base units).
   */
  if (order.quantity == null) {
    throw incompleteOrder(order, 'quantity');
  }
  const size = `${Math.abs(order.quantity)}`;
  if (options.type === OrderType.LIMIT) {
    if (order.limitPrice == null) {
      throw incompleteOrder(order, 'limitPrice');
    }
    const limit: PendingLimitOrder = {
      id: `${order.id}`,
      pair,
      price: `${order.limitPrice}`,
      side: options.side,
      size,
      type: OrderType.LIMIT,
    };
    return limit;
  }
  if (options.type === OrderType.STOP || options.type === OrderType.STOP_LIMIT) {
    /*
     * Read back from the response rather than echoed from the request: a venue that rounds the
     * trigger to a tick would otherwise be reported at the price asked for, and the whole point
     * of a protective stop is knowing where it actually sits.
     */
    if (order.stopPrice == null) {
      throw incompleteOrder(order, 'stopPrice');
    }
    if (options.type === OrderType.STOP) {
      const stop: PendingStopOrder = {
        id: `${order.id}`,
        pair,
        side: options.side,
        size,
        stopPrice: `${order.stopPrice}`,
        type: OrderType.STOP,
      };
      return stop;
    }
    if (order.limitPrice == null) {
      throw incompleteOrder(order, 'limitPrice');
    }
    const stopLimit: PendingStopLimitOrder = {
      id: `${order.id}`,
      pair,
      price: `${order.limitPrice}`,
      side: options.side,
      size,
      stopPrice: `${order.stopPrice}`,
      type: OrderType.STOP_LIMIT,
    };
    return stopLimit;
  }
  const market: PendingMarketOrder = {
    id: `${order.id}`,
    pair,
    side: options.side,
    size,
    type: OrderType.MARKET,
  };
  return market;
}
