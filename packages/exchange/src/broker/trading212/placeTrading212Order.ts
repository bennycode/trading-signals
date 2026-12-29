import {OrderSide, OrderType, type OrderOptions, type PendingOrder} from '../Broker.js';
import type {TradingPair} from '../TradingPair.js';
import type {Trading212API} from './api/Trading212API.js';
import type {Instrument} from './api/schema/InstrumentSchema.js';
import {Trading212StopTimeValidity, Trading212TimeValidity} from './api/schema/OrderSchema.js';
import {Trading212BrokerMapper} from './Trading212BrokerMapper.js';

export async function placeTrading212Order(
  api: Trading212API,
  instrument: Instrument | undefined,
  pair: TradingPair,
  options: OrderOptions
): Promise<PendingOrder> {
  // Trading212 encodes side in the sign of `quantity`: positive = BUY, negative = SELL.
  const signedQuantity = options.side === OrderSide.SELL ? -Number(options.size) : Number(options.size);
  const ticker = instrument?.ticker ?? pair.base;

  /*
   * `GOOD_TILL_CANCEL` rather than the `GTC` the limit endpoint takes: the stop endpoints answer
   * "Invalid payload" to the short spelling. A protective stop outlives the session it was placed
   * in, so expiring it at midnight would quietly leave the position unprotected overnight.
   */
  if (options.type === OrderType.STOP) {
    const order = await api.placeStopOrder({
      quantity: signedQuantity,
      stopPrice: Number(options.stopPrice),
      ticker,
      timeValidity: Trading212StopTimeValidity.GOOD_TILL_CANCEL,
    });
    return Trading212BrokerMapper.toPendingOrder(order, pair, options);
  }

  if (options.type === OrderType.STOP_LIMIT) {
    const order = await api.placeStopLimitOrder({
      limitPrice: Number(options.price),
      quantity: signedQuantity,
      stopPrice: Number(options.stopPrice),
      ticker,
      timeValidity: Trading212StopTimeValidity.GOOD_TILL_CANCEL,
    });
    return Trading212BrokerMapper.toPendingOrder(order, pair, options);
  }

  if (options.type === OrderType.LIMIT) {
    /*
     * Trading212 rejects GTC for stock limit orders ("Invalid payload"), so DAY is the only
     * time-in-force that works for them. The limit endpoint rejects `extendedHours` the same
     * way, whatever the instrument allows; only the market endpoint below accepts it.
     */
    const order = await api.placeLimitOrder({
      limitPrice: Number(options.price),
      quantity: signedQuantity,
      ticker,
      timeValidity: Trading212TimeValidity.DAY,
    });
    return Trading212BrokerMapper.toPendingOrder(order, pair, options);
  }

  /*
   * Whether an instrument reaches the 24/5 venue is a property of the instrument: Apple trades
   * there, Rolls-Royce on the London exchange does not. Claiming it for one that does not have it
   * misdescribes the order, so the instrument's own answer is used and left out when unknown.
   */
  const order = await api.placeMarketOrder({
    extendedHours: instrument?.extendedHours ?? undefined,
    quantity: signedQuantity,
    ticker,
  });
  return Trading212BrokerMapper.toPendingOrder(order, pair, options);
}
