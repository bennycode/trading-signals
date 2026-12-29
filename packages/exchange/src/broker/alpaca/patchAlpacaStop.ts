import {OrderType, type PendingStopLimitOrder} from '../Broker.js';
import type {TradingPair} from '../TradingPair.js';
import {AlpacaBrokerMapper} from './AlpacaBrokerMapper.js';
import type {AlpacaAPI} from './api/AlpacaAPI.js';

export async function patchAlpacaStop(
  api: AlpacaAPI,
  pair: TradingPair,
  resting: PendingStopLimitOrder,
  prices: {price: string; stopPrice: string}
): Promise<PendingStopLimitOrder> {
  const patched = await api.patchOrder(resting.id, {
    limit_price: prices.price,
    stop_price: prices.stopPrice,
  });
  const replacement = AlpacaBrokerMapper.toOpenOrder(patched, pair);

  /*
   * A patch that came back as anything but a stop-limit did not apply what this method promises,
   * and reporting it as a move would claim prices the position is not actually protected at.
   */
  if (replacement.type !== OrderType.STOP_LIMIT) {
    throw new Error(
      `Replacing the "${pair.base}" stop returned a "${replacement.type}" order rather than a stop-limit, so the limit of "${prices.price}" was not applied.`
    );
  }

  return replacement;
}
