import Big from 'big.js';

export function decimals(value: Big, places = 4): string {
  return value.round(places, Big.roundHalfUp).toString();
}

/** Rounds down to the venue's tick, so the tick can only widen the gap to the market, never tighten it. */
export function toTick(price: Big, increment: string): Big {
  const tick = new Big(increment);
  return tick.gt(0) ? price.div(tick).round(0, Big.roundDown).times(tick) : price;
}

/**
 * The worst price a triggered stop may fill at, so a gap through the trigger cannot sell the
 * position at any price the market happens to offer.
 */
export function toLimit(stopPrice: Big, atr: number, stopLimitAtrMultiple: string, increment: string): Big {
  const limitPrice = toTick(stopPrice.minus(new Big(atr).times(stopLimitAtrMultiple)), increment);

  if (limitPrice.lte(0)) {
    throw new Error(
      `A limit ${stopLimitAtrMultiple} average ranges below a stop of "${stopPrice.toString()}" lands at or below zero. Use a smaller --stop-limit-atr.`
    );
  }

  return limitPrice;
}
