import {OrderType, type PendingStopLimitOrder, type PendingStopOrder, type TradingPair} from '@typedtrader/exchange';
import {DEFAULT_ATR_TRAIL_MULTIPLE} from 'trading-strategies';
import {BROKERS, type BrokerKey, type CliBroker} from './cliBroker.js';
import type {Options} from './cliInvocation.js';
import {DEFAULT_STOP_LIMIT_ATR_MULTIPLE, readTrueRange} from './cliStop.js';
import {planTrail} from './cliTrail.js';

type TrailStopRequest = {broker: CliBroker; key: BrokerKey; pair: TradingPair; values: Options};

/** Moves the one resting stop of the pair up to the trail, or reports why it stays. */
export async function trailStop({broker, key, pair, values}: TrailStopRequest) {
  // A move always re-places the stop as a stop-limit.
  if (!broker.supportsStopLimitOrders) {
    throw new Error(`${BROKERS[key].id} cannot place a protective stop yet, so it cannot move one either.`);
  }

  const resting = (await broker.getOpenOrders(pair)).filter(
    (order): order is PendingStopLimitOrder | PendingStopOrder =>
      order.type === OrderType.STOP || order.type === OrderType.STOP_LIMIT
  );
  /*
   * Which of several stops a trail should move is a question only the holder can answer, and
   * guessing it either moves the wrong one or leaves part of the position behind.
   */
  const stop = resting.length === 1 ? resting[0] : undefined;

  if (stop === undefined) {
    throw new Error(
      `"${pair.base}" has ${resting.length} resting stops, and a trail needs exactly one to move. Cancel the ones that should not move first.`
    );
  }

  const trueRange = await readTrueRange(broker, pair);
  const move = planTrail({
    atr: trueRange.atr,
    atrMultiple: values.stopAtr ?? `${DEFAULT_ATR_TRAIL_MULTIPLE}`,
    increment: (await broker.getTradingRules(pair)).counter_increment,
    latestHigh: trueRange.latestHigh,
    price: trueRange.priorClose,
    restingLimitPrice: stop.type === OrderType.STOP_LIMIT ? stop.price : undefined,
    restingStopPrice: stop.stopPrice,
    stopLimitAtrMultiple: values.stopLimitAtr ?? DEFAULT_STOP_LIMIT_ATR_MULTIPLE,
  });

  if (move === null || values.dryRun) {
    return {moved: false, orderId: stop.id, plannedTrail: move, stopPrice: stop.stopPrice};
  }

  const replacement = await broker.replaceStopOrder(pair, stop, {
    price: move.limitPrice,
    stopPrice: move.stopPrice,
  });

  /*
   * The size comes from the replacement rather than the plan, which is what a venue that caps
   * the decimals of a quantity actually accepted.
   */
  return {moved: true, ...move, orderId: replacement.id, size: replacement.size};
}
