import {OrderType, type PendingOrder} from '@typedtrader/exchange';

/** The first block of a UUID, short enough to type; any other id has no dash and stays whole. */
export const shortIdOf = ({id}: PendingOrder) => id.split('-')[0] ?? id;

export const kindOf = ({side, type}: PendingOrder) => `${side} ${type.replace('_', ' ')}`;

export const sizeOf = (order: PendingOrder) =>
  order.type === OrderType.MARKET && order.sizeInCounter ? `${order.size} ${order.pair.counter}` : order.size;

export function priceOf(order: PendingOrder) {
  switch (order.type) {
    case OrderType.LIMIT:
      return order.price;
    case OrderType.STOP:
      return order.stopPrice;
    case OrderType.STOP_LIMIT:
      return `${order.stopPrice}, limit ${order.price}`;
    case OrderType.MARKET:
      return '-';
  }
}
