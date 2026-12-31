import Big from 'big.js';
import {SimplifiedHttpError} from '../../../util/SimplifiedHttpError.js';
import {ApiErrorSchema} from './schema/ApiErrorSchema.js';

const QUANTITY_PRECISION_MISMATCH = '/api-errors/quantity-precision-mismatch';
const MIN_POSITION_EXCEEDED = '/api-errors/min-opened-position-exceeded';
/** The refusal names the decimals it would have accepted, e.g. "invalid quantity precision 4". */
const DECIMALS_IN_DETAIL = /invalid quantity precision (\d+)/;

/** The refusal names what has to stay, e.g. "must have opened position at least 1.00". */
const REST_IN_DETAIL = /at least (\d+(?:\.\d+)?)/;

/** How many decimals a quantity carries, which is where stepping one off starts. */
export function decimalsOf(quantity: number): number {
  const [, fraction = ''] = new Big(quantity).toFixed().split('.');
  return fraction.length;
}

function readRefusal(error: unknown, type: string) {
  const body = ApiErrorSchema.safeParse(error instanceof SimplifiedHttpError ? error.data : undefined);
  return body.success && body.data.type === type ? body.data : undefined;
}

/**
 * The quantity to send a refused sell again with, or `undefined` where the refusal is another one.
 *
 * A position can carry more decimals than an order may, so a sell of all of it leaves a sliver behind.
 * Trading212 refuses that: what a sell leaves is either nothing or the minimum the refusal names.
 */
export function quantityLeavingMinimum(error: unknown, quantity: number): number | undefined {
  const rest = REST_IN_DETAIL.exec(readRefusal(error, MIN_POSITION_EXCEEDED)?.detail ?? '')?.[1];
  if (rest === undefined) {
    return undefined;
  }
  const smaller = new Big(quantity).plus(rest);
  return smaller.lt(0) ? smaller.toNumber() : undefined;
}

/**
 * The decimals to send a refused quantity again with, or `undefined` where the refusal says nothing
 * about precision and the order must stand as refused.
 *
 * Trading212 caps the decimals of a quantity per instrument — a US stock takes eight where a Xetra
 * ETF takes four — and publishes the cap nowhere: `minTradeQuantity` is absent from every instrument
 * the metadata endpoint returns, so the refusal is the only place it appears.
 *
 * Of that refusal only `type` is a published identifier; the number sits in prose. So the message is
 * read when it can be, and otherwise one decimal comes off and the venue decides again. Stepping down
 * cannot overshoot, because anything above the cap is refused and anything at or below it is accepted,
 * so the first quantity to be taken sits at exactly the cap. It only costs round trips, which is why
 * the named number is preferred: a reworded message then slows the retry instead of breaking it.
 */
export function nextQuantityPrecision(error: unknown, quantity: number): number | undefined {
  const refusal = readRefusal(error, QUANTITY_PRECISION_MISMATCH);
  if (refusal === undefined) {
    return undefined;
  }

  const named = DECIMALS_IN_DETAIL.exec(refusal.detail ?? '')?.[1];
  if (named !== undefined) {
    return Number(named);
  }

  const decimals = decimalsOf(quantity);
  return decimals === 0 ? undefined : decimals - 1;
}

/**
 * Truncated towards zero rather than rounded, so a sell never asks for more than the position holds
 * and a buy never spends more than it was told to.
 *
 * Over the decimal digits rather than by scaling, because scaling rounds first: `-1.6384999999999998`
 * times `1e4` is exactly `-16385` in binary floating point, so truncating afterwards would hand back
 * a larger quantity than it was given.
 */
export function truncateToPrecision(quantity: number, precision: number): number {
  return Number(new Big(quantity).round(precision, Big.roundDown));
}
