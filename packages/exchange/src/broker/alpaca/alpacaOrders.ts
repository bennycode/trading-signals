import type {Order} from './api/schema/OrderSchema.js';
import type {TradingPair} from '../TradingPair.js';
import type {
  OrderOptions,
  PendingLimitOrder,
  PendingMarketOrder,
  PendingOrder,
  PendingStopLimitOrder,
  PendingStopOrder,
} from '../Broker.js';
import {OrderSide, OrderType} from '../Broker.js';

export function toPendingOrder(order: Order, pair: TradingPair, options: OrderOptions) {
  if (order.type === 'market') {
    const pendingOrder: PendingMarketOrder = {
      clientOrderId: order.client_order_id,
      id: order.id,
      pair,
      side: options.side,
      /*
       * A notional order's size is an amount of cash rather than a quantity, which is only
       * readable from the field it came back in: whoever compares this order to the advice it
       * was placed for has no other way of telling the two apart.
       */
      size: order.notional ? `${order.notional}` : `${order.qty}`,
      sizeInCounter: Boolean(order.notional),
      type: OrderType.MARKET,
    };
    return pendingOrder;
  }
  if (order.type === 'stop') {
    const pendingOrder: PendingStopOrder = {
      clientOrderId: order.client_order_id,
      id: order.id,
      pair,
      side: options.side,
      size: `${order.qty}`,
      stopPrice: `${order.stop_price}`,
      type: OrderType.STOP,
    };
    return pendingOrder;
  }

  if (order.type === 'stop_limit') {
    const pendingOrder: PendingStopLimitOrder = {
      clientOrderId: order.client_order_id,
      id: order.id,
      pair,
      price: `${order.limit_price}`,
      side: options.side,
      size: `${order.qty}`,
      stopPrice: `${order.stop_price}`,
      type: OrderType.STOP_LIMIT,
    };
    return pendingOrder;
  }

  const pendingOrder: PendingLimitOrder = {
    clientOrderId: order.client_order_id,
    id: order.id,
    pair,
    price: `${order.limit_price}`,
    side: options.side,
    size: `${order.qty}`,
    type: OrderType.LIMIT,
  };
  return pendingOrder;
}

export function toOpenOrder(order: Order, pair: TradingPair): PendingOrder {
  const side = order.side === 'buy' ? OrderSide.BUY : OrderSide.SELL;

  if (order.type === 'market') {
    const pendingOrder: PendingMarketOrder = {
      clientOrderId: order.client_order_id,
      id: order.id,
      pair,
      side,
      /** @see {@link toPendingOrder} for why the denomination has to travel with the size. */
      size: order.notional ? `${order.notional}` : `${order.qty}`,
      sizeInCounter: Boolean(order.notional),
      type: OrderType.MARKET,
    };
    return pendingOrder;
  }

  /*
   * A resting stop has to come back as a stop. Reported as a limit it reads as an ordinary
   * working order, which cannot tell a protected position from a bare one, and its trigger — the
   * only price that matters about it — would be dropped on the floor.
   */
  if (order.stop_price !== null) {
    if (order.limit_price !== null) {
      const pendingStopLimit: PendingStopLimitOrder = {
        clientOrderId: order.client_order_id,
        id: order.id,
        pair,
        price: order.limit_price,
        side,
        size: `${order.qty}`,
        stopPrice: order.stop_price,
        type: OrderType.STOP_LIMIT,
      };
      return pendingStopLimit;
    }

    const pendingStop: PendingStopOrder = {
      clientOrderId: order.client_order_id,
      id: order.id,
      pair,
      side,
      size: `${order.qty}`,
      stopPrice: order.stop_price,
      type: OrderType.STOP,
    };
    return pendingStop;
  }

  const pendingOrder: PendingLimitOrder = {
    clientOrderId: order.client_order_id,
    id: order.id,
    pair,
    price: `${order.limit_price}`,
    side,
    size: `${order.qty}`,
    type: OrderType.LIMIT,
  };
  return pendingOrder;
}
