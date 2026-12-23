import Big from 'big.js';
import {OrderType, type Broker, type OrderSide} from '../broker/Broker.js';
import type {CandleFeed} from '../broker/MarketDataSource.js';
import type {TradingPair} from '../broker/TradingPair.js';

export interface OrderRequest {
  /** Left out for a market order. */
  limit?: string | undefined;
  side: OrderSide;
  /** Quantity in the base asset, e.g. "100" for 100 shares. */
  size: string;
}

export function submitOrder(broker: Broker, pair: TradingPair, {limit, side, size}: OrderRequest) {
  return limit
    ? broker.placeLimitOrder(pair, {price: limit, side, size})
    : broker.placeMarketOrder(pair, {side, size, sizeInCounter: false});
}

/** What an order would be worth and cost. Throws, with the reason, for one the trading rules refuse. */
export async function previewOrder(broker: Broker & CandleFeed, pair: TradingPair, {limit, side, size}: OrderRequest) {
  const quantity = new Big(size);
  const rules = await broker.getTradingRules(pair);
  if (quantity.lt(rules.base_min_size) || quantity.gt(rules.base_max_size)) {
    throw new Error(`Quantity must be between ${rules.base_min_size} and ${rules.base_max_size}.`);
  }
  if (new Big(rules.base_increment).gt(0) && !quantity.mod(rules.base_increment).eq(0)) {
    throw new Error(`Quantity must be a multiple of ${rules.base_increment}.`);
  }
  const price = limit
    ? new Big(limit)
    : new Big((await broker.getLatestCandle(pair, broker.getSmallestInterval())).close);
  if (limit && new Big(rules.counter_increment).gt(0) && !price.mod(rules.counter_increment).eq(0)) {
    throw new Error(`Limit price must be a multiple of ${rules.counter_increment}.`);
  }
  const notional = price.times(quantity);
  if (notional.lt(rules.counter_min_size)) {
    throw new Error(`Order value must be at least ${rules.counter_min_size} ${pair.counter}.`);
  }
  const type = limit ? OrderType.LIMIT : OrderType.MARKET;
  return {
    dryRun: true,
    estimatedFee: await broker.estimateFee(pair, type, notional, {price, size: quantity}),
    estimatedNotional: notional,
    order: {pair, price: limit, side, size, type},
    rules,
  };
}
