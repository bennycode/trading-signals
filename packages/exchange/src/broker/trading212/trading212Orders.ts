import {AmbiguousOrderError} from '../AmbiguousOrderError.js';
import type {TradingPair} from '../TradingPair.js';
import {
  OrderSide,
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

export function toOpenOrder(order: Order, pair: TradingPair): PendingOrder {
  /*
   * Callers must filter to QUANTITY-strategy orders before reaching this mapper;
   * VALUE-strategy orders store notional in `value`, not base quantity, and there's no
   * neutral representation for them yet. See `Trading212Broker.getOpenOrders`.
   */
  if (order.quantity == null) {
    throw new Error(`Trading212 returned an order without a quantity (id: ${order.id}).`);
  }
  const signedSize = order.quantity;
  const side = signedSize < 0 ? OrderSide.SELL : OrderSide.BUY;
  const size = `${Math.abs(signedSize)}`;

  if (order.type === 'LIMIT') {
    if (order.limitPrice == null) {
      throw new Error(`Trading212 returned a LIMIT order without a limitPrice (id: ${order.id}).`);
    }
    const limit: PendingLimitOrder = {
      id: `${order.id}`,
      pair,
      price: `${order.limitPrice}`,
      side,
      size,
      type: OrderType.LIMIT,
    };
    return limit;
  }

  /*
   * A resting stop reported as a market order would read as an order about to fill at any moment,
   * which is the opposite of what it is, so the trigger is carried through instead of dropped.
   */
  if (order.type === 'STOP' || order.type === 'STOP_LIMIT') {
    if (order.stopPrice == null) {
      throw new Error(`Trading212 returned a ${order.type} order without a stopPrice (id: ${order.id}).`);
    }
    if (order.type === 'STOP') {
      const stop: PendingStopOrder = {
        id: `${order.id}`,
        pair,
        side,
        size,
        stopPrice: `${order.stopPrice}`,
        type: OrderType.STOP,
      };
      return stop;
    }
    if (order.limitPrice == null) {
      throw new Error(`Trading212 returned a STOP_LIMIT order without a limitPrice (id: ${order.id}).`);
    }
    const stopLimit: PendingStopLimitOrder = {
      id: `${order.id}`,
      pair,
      price: `${order.limitPrice}`,
      side,
      size,
      stopPrice: `${order.stopPrice}`,
      type: OrderType.STOP_LIMIT,
    };
    return stopLimit;
  }

  const market: PendingMarketOrder = {
    id: `${order.id}`,
    pair,
    side,
    size,
    type: OrderType.MARKET,
  };
  return market;
}
