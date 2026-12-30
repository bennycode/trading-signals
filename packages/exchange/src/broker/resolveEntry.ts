import Big from 'big.js';
import {getFilledBaseAmount, type Fill} from './brokerTypes.js';
import type {OrderSide} from './orderEnums.js';
import type {TradingPair} from './TradingPair.js';

export interface ResolvedEntry {
  fee: Big;
  price: Big;
  side: OrderSide;
  size: Big;
}

/**
 * The entry a target is measured against: an order already filled, whose side and fee come from
 * the execution, or a hypothetical price treated as long unless told otherwise.
 *
 * The fill's own side is what separates a long from a short. Ignoring it prices a short's exit as
 * though the position had been bought, which moves the target the wrong way entirely.
 */
export async function resolveEntry(
  pair: TradingPair,
  entry: {orderId: string} | {fee?: Big | string; price: Big | string; side?: OrderSide; size: Big | string},
  longSide: OrderSide,
  getFillByOrderId: (pair: TradingPair, orderId: string) => Promise<Fill | undefined>
): Promise<ResolvedEntry> {
  if (!('orderId' in entry)) {
    return {
      fee: new Big(entry.fee ?? 0),
      price: new Big(entry.price),
      // A position is long unless stated otherwise, which is the common case.
      side: entry.side ?? longSide,
      size: new Big(entry.size),
    };
  }

  const fill = await getFillByOrderId(pair, entry.orderId);

  if (!fill) {
    throw new Error(
      `No fill found for order "${entry.orderId}" on ${pair.asString('/')}, so its cost basis is unknown.`
    );
  }

  const price = new Big(fill.price);
  const fee = new Big(fill.fee);

  return {
    // A fee taken in units of the asset cost what those units were bought for.
    fee: fill.feeAsset === pair.base ? fee.mul(price) : fee,
    price,
    side: fill.side,
    size: getFilledBaseAmount(fill),
  };
}
