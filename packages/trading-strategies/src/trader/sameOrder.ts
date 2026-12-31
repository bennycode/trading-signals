import Big from 'big.js';
import type {BigSource} from 'big.js';
import {OrderSide, OrderType} from '@typedtrader/exchange';
import type {PendingOrder, TradingRules} from '@typedtrader/exchange';
import {applyPrecision} from './applyPrecision.js';
import {AllAvailableAmount} from './TradingSessionTypes.js';
import type {OrderAdvice} from './TradingSessionTypes.js';

/** The price an order rests at: a limit's price, or the trigger of a stop. */
function priceOf(order: OrderAdvice | PendingOrder): BigSource | undefined {
  if ('stopPrice' in order) {
    return order.stopPrice;
  }
  return 'price' in order ? order.price : undefined;
}

function samePrice(advice: OrderAdvice, order: PendingOrder, rules: TradingRules): boolean {
  const wanted = priceOf(advice);
  const offered = priceOf(order);
  if (wanted === undefined || offered === undefined) {
    return wanted === offered;
  }
  // Compared as the exchange would hold it: a price is placed rounded to its increment.
  return applyPrecision(new Big(wanted), rules.counter_increment).eq(new Big(offered));
}

/**
 * What the advice actually went to the book as. A sell is never offered above the holding, so a
 * rule asking for more than is owned has an order for the holding instead, and comparing it
 * against the rule's own number would find a difference in every candle it rests through.
 */
function cappedByHolding(advice: OrderAdvice, amount: BigSource, ownedBase: Big): Big {
  const requested = new Big(amount);
  if (advice.side !== OrderSide.SELL || advice.amountIn !== 'base') {
    return requested;
  }
  return requested.gt(ownedBase) ? ownedBase : requested;
}

/** More than the decimals of a share an order cannot carry ever add up to, and too little to be worth a new stop. */
const MAX_SLIVER = '0.01';

/**
 * Whether a stop for the whole holding rests for as much of it as the venue takes: all but the rest it
 * asks to keep and the decimals an order cannot carry.
 */
function leavesOnlyTheRest(order: PendingOrder, ownedBase: Big, rest: string | undefined): boolean {
  if (order.type !== OrderType.STOP || rest === undefined) {
    return false;
  }
  const left = ownedBase.minus(order.size);
  // Exactly the rest means the position grew by it: without a sliver, the stop would have covered everything.
  return left.gt(rest) && left.lt(new Big(rest).plus(MAX_SLIVER));
}

/**
 * Whether the order already on the book is the one this advice asks for, in which case replacing
 * it would only cost it its place in the exchange's queue.
 *
 * Both sides are compared as the exchange holds them: a rule's price and size go through the same
 * rounding on the way to the book, so comparing what was written against what was placed would
 * find a difference in every unchanged order.
 *
 * `'all'` is the interesting case, because it names no quantity:
 *
 * - Selling all of something means the position, which changes as the position does. It is the
 *   same order only while the quantity resting on the book is still everything there is to sell.
 * - Buying with everything means the cash, and the resting order has already taken that cash out
 *   of the balance. There is nothing left to compare it against, so an unchanged price is what
 *   makes it the same order.
 */
export function sameOrder(
  advice: OrderAdvice,
  order: PendingOrder,
  context: {ownedBase: Big; rules: TradingRules}
): boolean {
  const {ownedBase, rules} = context;

  if (advice.side !== order.side || advice.type !== order.type || !samePrice(advice, order, rules)) {
    return false;
  }

  /*
   * The same number means different things in each currency: "1" of base is a quantity, "1" of
   * counter is an amount of cash to raise or spend.
   */
  const orderIsInCounter = 'sizeInCounter' in order && order.sizeInCounter === true;
  if (orderIsInCounter !== (advice.amountIn === 'counter')) {
    return false;
  }

  if (advice.amount === AllAvailableAmount) {
    return advice.side === OrderSide.SELL
      ? applyPrecision(ownedBase, rules.base_increment).eq(new Big(order.size)) ||
          leavesOnlyTheRest(order, ownedBase, rules.base_min_rest)
      : true;
  }

  const increment = advice.amountIn === 'base' ? rules.base_increment : rules.counter_increment;
  return applyPrecision(cappedByHolding(advice, advice.amount, ownedBase), increment).eq(new Big(order.size));
}
