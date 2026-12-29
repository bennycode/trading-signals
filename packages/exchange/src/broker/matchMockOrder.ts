import Big from 'big.js';
import {OrderPosition, OrderType, type Candle, type Fill, type PendingOrder} from './Broker.js';
import {limitFillPrice, marketFillPrice, stopTriggerPrice} from './brokerMockPricing.js';

export interface MockCosts {
  clampSlippage: boolean;
  feeRateOf(orderType: OrderType): Big;
  slippageRate: Big;
}

/** Where an order fills on this candle, or `null` when the candle never reached it. */
function fillPriceOf(order: PendingOrder, range: {high: Big; low: Big; open: Big}, costs: MockCosts): Big | null {
  switch (order.type) {
    case OrderType.LIMIT:
      return limitFillPrice(order.side, new Big(order.price), range);
    case OrderType.STOP: {
      // Once triggered it is a market order, and slips like one from where it was triggered.
      const triggeredAt = stopTriggerPrice(order.side, new Big(order.stopPrice), range);
      return (
        triggeredAt &&
        marketFillPrice(order.side, {...range, open: triggeredAt}, costs.slippageRate, costs.clampSlippage)
      );
    }
    case OrderType.MARKET:
      return marketFillPrice(order.side, range, costs.slippageRate, costs.clampSlippage);
    case OrderType.STOP_LIMIT:
      throw new Error('STOP_LIMIT orders are not simulated.');
    default: {
      const unhandled: never = order;
      throw new Error(`Unhandled order: ${JSON.stringify(unhandled)}`);
    }
  }
}

/** The fill a pending order gets from this candle, or `null` when it stays pending. */
export function matchMockOrder(order: PendingOrder, candle: Candle, costs: MockCosts): Fill | null {
  const range = {high: new Big(candle.high), low: new Big(candle.low), open: new Big(candle.open)};
  const fillPrice = fillPriceOf(order, range, costs);
  if (!fillPrice) {
    return null;
  }

  const feeRate = costs.feeRateOf(order.type);
  let fee: Big;
  let size: string;

  if (order.type === OrderType.MARKET && order.sizeInCounter) {
    /*
     * Notional order: `size` is the total counter spend. The fee comes out of that
     * spend, and the base quantity is whatever the remainder buys at the fill price —
     * conversion happens here, at fill time, never at placement time with a stale price.
     */
    const grossCounter = new Big(order.size);
    const netCounter = grossCounter.div(new Big(1).plus(feeRate));
    fee = grossCounter.minus(netCounter);
    size = netCounter.div(fillPrice).toFixed();
  } else {
    fee = new Big(order.size).mul(fillPrice).mul(feeRate);
    size = order.size;
  }

  return {
    created_at: candle.openTimeInISO,
    fee: fee.toFixed(),
    feeAsset: order.pair.counter,
    order_id: order.id,
    pair: order.pair,
    position: OrderPosition.LONG,
    price: fillPrice.toFixed(),
    side: order.side,
    size,
  };
}
