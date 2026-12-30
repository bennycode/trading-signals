import Big from 'big.js';
import {
  OrderPosition,
  OrderSide,
  OrderType,
  type Candle,
  type Fill,
  type PendingOrder,
  type TradingRules,
} from './Broker.js';
import {limitFillPrice, marketFillPrice, roundDownToIncrement, stopTriggerPrice} from './brokerMockPricing.js';

export interface MockCosts {
  clampSlippage: boolean;
  feeRateOf(orderType: OrderType): Big;
  slippageRate: Big;
}

export interface MockFunds {
  /** What a buy can spend: the cash reserved for it plus whatever is free. */
  cash: Big;
  rules: Pick<TradingRules, 'base_increment' | 'base_min_size'>;
}

/**
 * The part of a buy sized in units that the account can pay for. The cash was reserved at the last
 * close, so an order using most of the balance can cost more than there is once the next candle opens
 * higher. Filling it whole would lend the backtest money.
 */
function affordableSize(size: Big, unitCost: Big, {cash, rules}: MockFunds): Big | null {
  if (size.mul(unitCost).lte(cash)) {
    return size;
  }
  const affordable = roundDownToIncrement(cash.div(unitCost), new Big(rules.base_increment));
  return affordable.gt(0) && affordable.gte(rules.base_min_size) ? affordable : null;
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

/**
 * The fill a pending order gets from this candle, or `null` when the candle does not reach its price
 * or the account cannot pay for the smallest size.
 */
export function matchMockOrder(order: PendingOrder, candle: Candle, costs: MockCosts, funds: MockFunds): Fill | null {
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
    const requested = new Big(order.size);
    const filled =
      order.side === OrderSide.BUY
        ? affordableSize(requested, fillPrice.mul(new Big(1).plus(feeRate)), funds)
        : requested;
    if (!filled) {
      return null;
    }
    fee = filled.mul(fillPrice).mul(feeRate);
    size = filled.toFixed();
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
