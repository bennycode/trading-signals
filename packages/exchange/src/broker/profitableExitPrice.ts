import Big from 'big.js';
import type {FeeEstimateOrder, Fill} from './Broker.js';
import {OrderSide, OrderType} from './orderEnums.js';
import type {TradingPair} from './TradingPair.js';
import {solveExitPrice} from './solveExitPrice.js';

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

  return {fee: new Big(fill.fee), price: new Big(fill.price), side: fill.side, size: new Big(fill.size)};
}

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

/** The part of a broker this needs, kept structural so the module does not depend on the class. */
export interface ExitPriceBroker {
  estimateFee(pair: TradingPair, orderType: OrderType, notional: Big, order?: FeeEstimateOrder): Promise<{total: Big}>;
  getFillByOrderId(pair: TradingPair, orderId: string): Promise<Fill | undefined>;
  getName(): string;
  getTradingRules(pair: TradingPair): Promise<{counter_increment: string}>;
}

/**
 * What an exit has to fetch to be worth taking.
 *
 * A percentage target is not a profit: on a small position the round trip can cost more than the
 * move it is measured against. One share of Ford bought at USD 11.55 cost USD 0.12 to buy and USD
 * 0.12 to sell, so a 1% take-profit at 11.78 would have realised a loss.
 *
 * Which way the bound runs depends on the position: a long needs a floor to sell above, a short a
 * ceiling to buy back below, and the entry's side decides. The entry is an order already filled,
 * with its side and fee read from the execution, or a hypothetical price treated as long unless
 * `side` says otherwise. `minProfit` defaults to one cent, the smallest amount a currency can
 * express.
 *
 * Everything is denominated in `pair.counter`, `minProfit` included. A broker that debits fees in
 * another currency (Trading212 bills a EUR account in EUR for a USD instrument) needs
 * `feeToCounterRate`; without it the sum would silently mix currencies, so the call fails instead.
 */
export async function resolveProfitableExitPrice(input: {
  broker: ExitPriceBroker;
  entry: ExitPriceEntry;
  feeAsset: string;
  options?: ExitPriceOptions | undefined;
  pair: TradingPair;
}): Promise<ProfitableExitPrice> {
  const {broker, entry, feeAsset, options, pair} = input;
  const minProfit = new Big(options?.minProfit ?? '0.01');
  const orderType = options?.orderType ?? OrderType.LIMIT;
  const currency = pair.counter;

  /*
   * A fee in another currency is not comparable with a price in `pair.counter`, and adding the two
   * would produce a confident but meaningless target. Converting needs a rate this module has no
   * way to look up, so the caller supplies one or gets an error.
   */
  if (feeAsset !== currency && options?.feeToCounterRate === undefined) {
    throw new Error(
      `${broker.getName()} debits fees in ${feeAsset} while ${pair.asString('/')} is priced in ${currency}. Pass \`feeToCounterRate\` (${feeAsset}\u2192${currency}) so the fees can be added to the price.`
    );
  }

  const feeRate = new Big(options?.feeToCounterRate ?? 1);
  const resolved = await resolveEntry(pair, entry, OrderSide.BUY, (target, orderId) =>
    broker.getFillByOrderId(target, orderId)
  );

  if (resolved.size.lte(0)) {
    throw new Error(`Cannot price an exit for a position of ${resolved.size.toFixed()} ${pair.base}.`);
  }

  const isShort = resolved.side === OrderSide.SELL;
  const rules = await broker.getTradingRules(pair);
  const entryFee = resolved.fee.mul(feeRate);

  const solved = await solveExitPrice({
    currency,
    entryFee,
    entryPrice: resolved.price,
    /*
     * The size is the position being closed and the notional is that size at the candidate
     * price, so both are known exactly. A broker billing per share needs them: handed a notional
     * alone it has to divide by some price, and the only one it has is the current quote, which
     * prices a different number of shares than the exit actually sells.
     */
    estimateExitFee: async (notional, price) =>
      (await broker.estimateFee(pair, orderType, notional, {price, size: resolved.size})).total.mul(feeRate),
    isShort,
    minProfit,
    size: resolved.size,
    tick: new Big(rules.counter_increment),
  });

  return {
    currency,
    entryFee,
    entrySide: resolved.side,
    entryValue: solved.entryValue,
    exitFee: solved.exitFee,
    exitSide: isShort ? OrderSide.BUY : OrderSide.SELL,
    minProfit,
    price: solved.price,
    profit: solved.profit,
  };
}
