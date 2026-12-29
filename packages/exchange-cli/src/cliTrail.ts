import Big from 'big.js';
import {atrTrailStop} from 'trading-strategies';
import {decimals, toLimit, toTick} from './stopPrices.js';

export type TrailMove = {
  /**
   * What the new stop is measured down from: the latest high when the trail ratchets up, or the
   * resting trigger itself when only the limit is being brought to the configured multiple.
   */
  anchor: 'high' | 'resting stop';
  anchorPrice: string;
  atr: string;
  atrMultiple: string;
  /** Worst price the triggered order may fill at, so a gap cannot sell the position at any price. */
  limitPrice: string;
  previousStopPrice: string;
  stopPrice: string;
};

/**
 * Brings a resting stop to the distances it is configured for, or returns `null` where it already
 * holds them.
 *
 * The trigger ratchets: it rises to a multiple of the average range below the latest high and never
 * falls. The resting stop is the only record of how high the position has been, because each one
 * was placed a multiple below the high of its own session, so refusing to move it down makes the
 * succession of stops that record. No entry date and no stored high are needed to continue the
 * trail, and a position that has fallen back does not drag its stop down with it.
 *
 * The limit does not ratchet, because it is a choice about how a triggered order may fill rather
 * than a level that has been earned. So a trigger that cannot rise still gets its limit corrected,
 * which is the only way a changed limit multiple reaches a stop already resting at the right
 * trigger.
 */
export function planTrail(options: {
  atr: number;
  atrMultiple: string;
  increment: string;
  latestHigh: string;
  price: string;
  restingLimitPrice?: string | undefined;
  restingStopPrice: string;
  stopLimitAtrMultiple: string;
}): TrailMove | null {
  const {atr, atrMultiple, increment, latestHigh, price, restingLimitPrice, restingStopPrice, stopLimitAtrMultiple} =
    options;
  const trailed = toTick(atrTrailStop(latestHigh, atr, atrMultiple), increment);
  const ratchets = trailed.gt(restingStopPrice);
  const stopPrice = ratchets ? trailed : new Big(restingStopPrice);

  /*
   * A stop at or above the market triggers the moment it is placed, which sells a position the
   * trail exists to keep. It happens whenever the session has given back more than the multiple
   * from its own high, so it is an ordinary outcome rather than a failure. A stop already resting
   * there is left alone for the same reason: re-placing it would fire it.
   */
  if (stopPrice.gte(price)) {
    return null;
  }

  const limitPrice = toLimit(stopPrice, atr, stopLimitAtrMultiple, increment);

  /*
   * An absent resting limit is a plain stop, and turning one into a stop-limit decides whether it
   * fills at all rather than at what price. That is too large a change to make as a side effect of
   * a trail that has nothing else to do, so it waits for a trigger that has actually earned a move.
   */
  if (!ratchets && (restingLimitPrice === undefined || limitPrice.eq(restingLimitPrice))) {
    return null;
  }

  return {
    anchor: ratchets ? 'high' : 'resting stop',
    anchorPrice: ratchets ? latestHigh : restingStopPrice,
    atr: decimals(new Big(atr)),
    atrMultiple,
    limitPrice: limitPrice.toString(),
    previousStopPrice: restingStopPrice,
    stopPrice: stopPrice.toString(),
  };
}
