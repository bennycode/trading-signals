import type Big from 'big.js';
import type {OrderSide, OrderType} from './orderEnums.js';

export type ExitPriceEntry =
  | {orderId: string}
  | {fee?: Big | string; price: Big | string; side?: OrderSide; size: Big | string};

export interface ExitPriceOptions {
  /** Multiplier from the fee currency into `pair.counter`, needed only when the two differ. */
  feeToCounterRate?: Big | string;
  minProfit?: Big | string;
  orderType?: OrderType;
}

export interface ProfitableExitPrice {
  currency: string;
  entryFee: Big;
  /** `BUY` for a long position, `SELL` for a short one. Taken from the fill when resolved by id. */
  entrySide: OrderSide;
  /** A long's total outlay including its fee, or a short's proceeds net of it. */
  entryValue: Big;
  exitFee: Big;
  /** The side that closes the position: `SELL` out of a long, `BUY` back into a short. */
  exitSide: OrderSide;
  minProfit: Big;
  price: Big;
  profit: Big;
}
