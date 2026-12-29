import {AmbiguousOrderError} from './AmbiguousOrderError.js';
import type {BrokerContract} from './BrokerContract.js';
import {OrderType} from './orderEnums.js';
import type {PendingStopLimitOrder, PendingStopOrder, StopLimitOrderOptions, StopOrderOptions} from './orderTypes.js';
import type {TradingPair} from './TradingPair.js';

interface StopBroker extends Pick<BrokerContract, 'cancelOrderById' | 'getName' | 'supportsStopLimitOrders'> {
  placeStopLimitOrder(
    pair: TradingPair,
    options: Omit<StopLimitOrderOptions, 'type' | 'sizeInCounter'>
  ): Promise<PendingStopLimitOrder>;
  placeStopOrder(
    pair: TradingPair,
    options: Omit<StopOrderOptions, 'type' | 'sizeInCounter'>
  ): Promise<PendingStopOrder>;
}

type Stop = PendingStopLimitOrder | PendingStopOrder;

function restore(broker: StopBroker, pair: TradingPair, resting: Stop): Promise<Stop> {
  const {side, size, stopPrice} = resting;
  return resting.type === OrderType.STOP_LIMIT
    ? broker.placeStopLimitOrder(pair, {price: resting.price, side, size, stopPrice})
    : broker.placeStopOrder(pair, {side, size, stopPrice});
}

export async function replaceStopOrder(
  broker: StopBroker,
  pair: TradingPair,
  resting: PendingStopLimitOrder | PendingStopOrder,
  prices: {price: string; stopPrice: string}
): Promise<PendingStopLimitOrder> {
  // Refused before the cancel, so an unsupported move leaves the resting stop exactly as it was.
  if (!broker.supportsStopLimitOrders) {
    throw new Error(`${broker.getName()} cannot place a stop-limit order, so it cannot move a stop to one.`);
  }
  await broker.cancelOrderById(pair, resting.id);

  try {
    return await broker.placeStopLimitOrder(pair, {
      price: prices.price,
      side: resting.side,
      size: resting.size,
      stopPrice: prices.stopPrice,
    });
  } catch (error) {
    if (error instanceof AmbiguousOrderError) {
      throw error;
    }
    const restored = await restore(broker, pair, resting);

    /*
     * A venue that caps the decimals of a size can accept the restoration only at a smaller one,
     * which leaves part of the position uncovered. That belongs in the message, because the
     * caller learns of this outcome from the error and from nowhere else.
     */
    const coverage = restored.size === resting.size ? '' : ` It covers ${restored.size} rather than ${resting.size}.`;

    throw new Error(
      `Moving the "${pair.base}" stop from "${resting.stopPrice}" to "${prices.stopPrice}" failed, so the original was put back as order "${restored.id}".${coverage}`,
      {cause: error}
    );
  }
}
