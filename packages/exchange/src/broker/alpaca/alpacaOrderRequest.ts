import {OrderSide, OrderType, type OrderOptions} from '../Broker.js';
import type {AlpacaAPI} from './api/AlpacaAPI.js';

/**
 * The one place the neutral order vocabulary meets Alpaca's, so a new order type cannot be
 * half-translated: leaving an entry out is a compile error rather than an order quietly placed as a
 * market order.
 */
export const ALPACA_ORDER_TYPES = {
  [OrderType.LIMIT]: 'limit',
  [OrderType.MARKET]: 'market',
  [OrderType.STOP]: 'stop',
  [OrderType.STOP_LIMIT]: 'stop_limit',
} as const satisfies Record<OrderType, string>;

export function toOrderRequest(
  options: OrderOptions,
  symbol: string,
  isCrypto: boolean,
  clientOrderId: string
): Parameters<AlpacaAPI['postOrder']>[0] {
  /*
   * Crypto orders cannot use 'day' and must be placed with 'gtc' (error code: 42210000)
   * Stock fractional and notional orders must use 'day' (error code: 42210000), whole share orders can use 'gtc'
   * @see https://docs.alpaca.markets/docs/fractional-trading
   */
  const isFractional = options.sizeInCounter || options.size.includes('.');
  const time_in_force = isCrypto || !isFractional ? 'gtc' : 'day';
  const carriesLimit = options.type === OrderType.LIMIT || options.type === OrderType.STOP_LIMIT;
  const carriesTrigger = options.type === OrderType.STOP || options.type === OrderType.STOP_LIMIT;

  return {
    client_order_id: clientOrderId,
    side: options.side === OrderSide.BUY ? 'buy' : 'sell',
    symbol,
    time_in_force,
    type: ALPACA_ORDER_TYPES[options.type],
    ...(options.sizeInCounter ? {notional: options.size} : {qty: options.size}),
    ...(carriesLimit && 'price' in options ? {limit_price: options.price} : {}),
    ...(carriesTrigger && 'stopPrice' in options ? {stop_price: options.stopPrice} : {}),
    // @see https://docs.alpaca.markets/docs/orders-at-alpaca#submitting-an-extended-hours-eligible-order
    ...(options.type === OrderType.LIMIT && time_in_force === 'day' ? {extended_hours: true} : {}),
  };
}
