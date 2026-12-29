import type {TradingPair} from '../TradingPair.js';
import {
  OrderSide,
  OrderType,
  type PendingLimitOrder,
  type PendingMarketOrder,
  type PendingOrder,
  type PendingStopLimitOrder,
  type PendingStopOrder,
} from '../Broker.js';
import type {Order} from './api/schema/OrderSchema.js';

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

/**
 * VALUE-strategy orders (notional amount in `value` instead of `quantity`) are dropped: neutral
 * `PendingOrder.size` is base-asset units, not notional. Resting stops are not dropped, because
 * a caller that cannot see them cannot tell a protected position from a bare one.
 */
export function isSizedOrder(order: Order): boolean {
  return order.quantity != null;
}
