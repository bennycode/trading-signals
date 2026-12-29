import Big from 'big.js';
import {
  OrderSide,
  getFilledBaseAmount,
  previewOrder,
  runBrokerAction,
  submitOrder,
  type TradingPair,
} from '@typedtrader/exchange';
import {classifyAtrMultiple} from 'trading-strategies';
import {BROKERS, type BrokerKey, type CliBroker} from './cliBroker.js';
import type {Options} from './cliInvocation.js';
import {waitForOrder} from './cliOrders.js';
import {DEFAULT_STOP_LIMIT_ATR_MULTIPLE, planStop, previewDistance, readTrueRange} from './cliStop.js';
import {argument} from './commandArguments.js';

type PlaceOrderRequest = {
  args: readonly string[];
  broker: CliBroker;
  command: 'buy' | 'sell';
  key: BrokerKey;
  pair: TradingPair;
  poll: number;
  timeout: number;
  values: Options;
};

/** Places the order and, where a buy asks for it, the protective stop below its fill. */
export async function placeOrder({args, broker, command, key, pair, poll, timeout, values}: PlaceOrderRequest) {
  const request = {
    limit: values.limit,
    side: command === 'buy' ? OrderSide.BUY : OrderSide.SELL,
    size: argument(args, 1, 'order size'),
  };
  const atrMultiple = command === 'buy' ? values.stopAtr : undefined;

  if (atrMultiple === undefined) {
    return runBrokerAction(broker, {action: 'order.place', dryRun: values.dryRun, pair, ...request});
  }

  /*
   * Asked before the order rather than after it, because the outcome to avoid is a filled
   * position whose protective exit then turns out to be unplaceable.
   */
  if (!broker.supportsStopLimitOrders) {
    throw new Error(
      `${BROKERS[key].id} cannot place a protective stop yet. Omit --stop-atr and place the stop yourself.`
    );
  }

  if (values.dryRun) {
    // The preview's own rule checks come first, so a rejected order says why it was rejected.
    const preview = await previewOrder(broker, pair, request);
    const planned = await readTrueRange(broker, pair);

    return {
      ...preview,
      plannedStop: {
        atr: planned.atr,
        atrMultiple,
        atrPercent: planned.atrPercent,
        distancePercent: previewDistance(atrMultiple, planned.atrPercent),
        room: classifyAtrMultiple(Number(atrMultiple)),
      },
    };
  }

  const trueRange = await readTrueRange(broker, pair);
  const order = await submitOrder(broker, pair, request);

  const {fill} = await waitForOrder(broker, pair, order.id, timeout, poll);
  const placement = planStop({
    anchorPrice: new Big(fill.price),
    atr: trueRange.atr,
    atrMultiple,
    atrPercent: trueRange.atrPercent,
    increment: (await broker.getTradingRules(pair)).counter_increment,
    priorClose: trueRange.priorClose,
    stopLimitAtrMultiple: values.stopLimitAtr ?? DEFAULT_STOP_LIMIT_ATR_MULTIPLE,
  });
  const stop = await broker.placeStopLimitOrder(pair, {
    price: placement.limitPrice,
    side: OrderSide.SELL,
    size: getFilledBaseAmount(fill).toString(),
    stopPrice: placement.stopPrice,
  });

  return {fill, order, stop: {...placement, orderId: stop.id, stopPrice: stop.stopPrice}};
}
