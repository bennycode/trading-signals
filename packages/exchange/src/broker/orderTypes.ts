import type {OrderSide, OrderType} from './orderEnums.js';
import type {TradingPair} from './TradingPair.js';

interface OrderBase {
  /**
   * An id the caller chooses, which the venue keeps with the order and refuses a second order for.
   * A placement retried after a timeout therefore cannot open a second order, and an order placed
   * before a restart can be recognised by it. Only on a broker whose `supportsClientOrderIds` says so.
   */
  clientOrderId?: string;
  side: OrderSide;
  size: string;
  type: OrderType;
}

export interface ExchangePendingOrderBase {
  /** The id the order was placed with, where the venue keeps one. */
  clientOrderId?: string;
  id: string;
  pair: TradingPair;
  side: OrderSide;
  size: string;
  type: OrderType;
}

export interface PendingLimitOrder extends ExchangePendingOrderBase {
  price: string;
  type: 'LIMIT';
}

export interface PendingMarketOrder extends ExchangePendingOrderBase {
  /** Market orders don't have a price. */
  type: 'MARKET';
  /** When `true`, `size` is a counter-currency (notional) amount, not a base quantity. */
  sizeInCounter?: boolean;
}

/**
 * Example: SHOP/USD
 * - Buy: "sizeInCounter": true with "size": 200 means "I want to buy as much as I can for a total amount of 200 USD (notional)
 * - Sell: "sizeInCounter": true with "size": 200 means "I want to sell as much as possible, so I get 200 USD (notional)
 * - Sell: "sizeInCounter": false with "size": 200 means "I want to sell 200 stocks for whatever is the current price (quantitative)
 * - Buy: "sizeInCounter": false with "size": 200 means "I want to buy 200 stocks for whatever is the current price on the exchange (quantitative)
 */
export interface MarketOrderOptions extends OrderBase {
  sizeInCounter: boolean;

  type: 'MARKET';
}

export interface LimitOrderOptions extends OrderBase {
  price: string;

  sizeInCounter: false;
  type: 'LIMIT';
}

/**
 * A resting order that becomes live once the market trades through `stopPrice`. On a long position
 * it is the protective exit, so the trigger sits below the market and the order sells into the
 * decline it is there to escape.
 */
export interface StopOrderOptions extends OrderBase {
  sizeInCounter: false;
  /** Price that activates the order, not the price it fills at. */
  stopPrice: string;
  type: 'STOP';
}

export interface StopLimitOrderOptions extends OrderBase {
  /** Worst price the triggered order may fill at. */
  price: string;
  sizeInCounter: false;
  /** Price that activates the order. */
  stopPrice: string;
  type: 'STOP_LIMIT';
}

export type OrderOptions = MarketOrderOptions | LimitOrderOptions | StopOrderOptions | StopLimitOrderOptions;

export interface PendingStopOrder extends ExchangePendingOrderBase {
  stopPrice: string;
  type: 'STOP';
}

export interface PendingStopLimitOrder extends ExchangePendingOrderBase {
  price: string;
  stopPrice: string;
  type: 'STOP_LIMIT';
}

export type PendingOrder = PendingLimitOrder | PendingMarketOrder | PendingStopOrder | PendingStopLimitOrder;

/**
 * What became of an order placed under a client order id: still working or finished, and how much of
 * it has filled either way, since an order can fill in parts. A finished order that filled nothing
 * was cancelled, expired or refused.
 */
export type ClientOrderState = {filledSize: string} & (
  | {kind: 'open'; order: PendingOrder}
  /** `orderId` is the broker's id of the finished order, which is what its fills name. */
  | {kind: 'closed'; orderId: string}
);
