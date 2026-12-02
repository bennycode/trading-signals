import Big from 'big.js';
import {ms} from 'ms';
import type {MarketDataSource, TradingPair} from '@typedtrader/exchange';
import {
  AtrPercent,
  atrMultipleToPercent,
  atrTrailStop,
  classifyAtrMultiple,
  type AtrRoomVerdict,
} from 'trading-strategies';

/** Daily bars, because an ATR stop is conventionally read off the same chart the position is held on. */
const TIMEFRAME = '1d';
const TRUE_RANGE_PERIOD = 14;
/** Enough daily bars for Wilder's smoothing to settle rather than the bare minimum to produce a number. */
const WARM_UP_BARS = 60;

/**
 * Half a range below the trigger clears ordinary slippage while still refusing the fills a gap
 * through the stop would otherwise take.
 */
export const DEFAULT_STOP_LIMIT_ATR_MULTIPLE = '0.5';

export type StopPlacement = {
  /**
   * What the multiple was measured from. A multiple with no anchor named is not a number anyone can
   * check: the same stop reads as 1.8x below a spiked fill and 0.8x below where the stock trades.
   */
  anchor: 'fill';
  anchorPrice: string;
  atr: string;
  atrMultiple: string;
  /** ATR as a percent of price, so the stop distance can be compared across instruments. */
  atrPercent: string;
  /** How far below the anchor the stop sits, in percent. */
  distancePercent: string;
  /** Worst price the triggered order may fill at, so a gap cannot sell the position at any price. */
  limitPrice: string;
  /**
   * The same stop expressed as a multiple of the last daily close rather than of the fill. A fill
   * well above that close means the stop is nearer the market than the multiple suggests.
   */
  priorCloseMultiple: string;
  /** Whether the multiple leaves the stop inside the instrument's normal noise. */
  room: AtrRoomVerdict;
  stopPrice: string;
};

export type RestingStop = StopPlacement & {orderId: string};

function decimals(value: Big, places = 4): string {
  return value.round(places, Big.roundHalfUp).toString();
}

/** Reads the instrument's average range off its own daily bars. */
export async function readTrueRange(broker: Pick<MarketDataSource, 'getRecentCandles'>, pair: TradingPair) {
  const candles = await broker.getRecentCandles(pair, WARM_UP_BARS, ms(TIMEFRAME));
  const average = new AtrPercent(TRUE_RANGE_PERIOD);

  for (const candle of candles) {
    average.add({close: Number(candle.close), high: Number(candle.high), low: Number(candle.low)});
  }

  const atr = average.atr;
  const atrPercent = average.value;
  const latest = candles.at(-1);

  if (atr === null || atrPercent === null || latest === undefined) {
    throw new Error(
      `"${pair.base}" has no average range yet: ${candles.length} daily candles arrived, ${TRUE_RANGE_PERIOD} are needed. Buy without --stop-atr, or place the stop by hand.`
    );
  }

  return {atr, atrPercent, latestHigh: latest.high, priorClose: latest.close};
}

/** Rounds down to the venue's tick, so the tick can only widen the gap to the market, never tighten it. */
function toTick(price: Big, increment: string): Big {
  const tick = new Big(increment);
  return tick.gt(0) ? price.div(tick).round(0, Big.roundDown).times(tick) : price;
}

/**
 * The worst price a triggered stop may fill at, so a gap through the trigger cannot sell the
 * position at any price the market happens to offer.
 */
function toLimit(stopPrice: Big, atr: number, stopLimitAtrMultiple: string, increment: string): Big {
  const limitPrice = toTick(stopPrice.minus(new Big(atr).times(stopLimitAtrMultiple)), increment);

  if (limitPrice.lte(0)) {
    throw new Error(
      `A limit ${stopLimitAtrMultiple} average ranges below a stop of "${stopPrice.toString()}" lands at or below zero. Use a smaller --stop-limit-atr.`
    );
  }

  return limitPrice;
}

/**
 * Places the protective stop a multiple of the average range below the price actually paid.
 *
 * Rounding goes down to the venue's tick, so the tick can only widen the gap and never tighten it,
 * and the multiple is kept with the anchor it was measured from. The stop is a fixed floor from the
 * entry rather than a trail: a trail ratchets up and eventually sells every position it protects.
 */
export function planStop(options: {
  anchorPrice: Big;
  atr: number;
  atrMultiple: string;
  atrPercent: number;
  increment: string;
  stopLimitAtrMultiple: string;
  priorClose: string;
}): StopPlacement {
  const {anchorPrice, atr, atrMultiple, atrPercent, increment, stopLimitAtrMultiple, priorClose} = options;
  const stopPrice = toTick(atrTrailStop(anchorPrice, atr, atrMultiple), increment);

  if (stopPrice.lte(0)) {
    throw new Error(
      `A ${atrMultiple}x stop below a fill of "${anchorPrice.toString()}" lands at or below zero. Use a smaller --stop-atr.`
    );
  }

  return {
    anchor: 'fill',
    anchorPrice: anchorPrice.toString(),
    atr: decimals(new Big(atr)),
    atrMultiple,
    atrPercent: decimals(new Big(atrPercent), 2),
    distancePercent: decimals(anchorPrice.minus(stopPrice).div(anchorPrice).times(100), 2),
    limitPrice: toLimit(stopPrice, atr, stopLimitAtrMultiple, increment).toString(),
    priorCloseMultiple: decimals(new Big(priorClose).minus(stopPrice).div(atr), 2),
    room: classifyAtrMultiple(Number(atrMultiple)),
    stopPrice: stopPrice.toString(),
  };
}

/** The percentage a given ATR multiple works out to, for a dry run that has no fill to anchor on. */
export function previewDistance(atrMultiple: string, atrPercent: number): string {
  return decimals(new Big(atrMultipleToPercent(Number(atrMultiple), atrPercent)), 2);
}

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
