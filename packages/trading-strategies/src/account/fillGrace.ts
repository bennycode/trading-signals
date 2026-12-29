import {ONE_MINUTE_IN_MS, OrderSide} from '@typedtrader/exchange';
import type {FeeRate, Fill, OrderSide as Side, PendingOrder, TradingPair, TradingRules} from '@typedtrader/exchange';
import {sessionBalances} from '../trader/sessionBalances.js';
import type {TradingSessionState} from '../trader/TradingSessionTypes.js';
import type {AccountSnapshot} from './AccountSnapshot.js';

/**
 * How long an order that left the book still counts as working. A filled order leaves the book when
 * it fills, which is before its fill is reported: Trading212 polls fills once a minute, so anything
 * shorter would read a fill on its way as an order that is gone, and a strategy would adopt the
 * position that fill is about to explain.
 */
const FILL_REPORT_GRACE_IN_MS = 2 * ONE_MINUTE_IN_MS;
/** An order gone from the book this long is forgotten: cancelled, or filled with its fill long heard. */
export const FORGOTTEN_AFTER_MS = 24 * 60 * ONE_MINUTE_IN_MS;

/**
 * The orders a candle strategy placed whose fill it has not heard yet. Only their fills reach it: an
 * order placed by hand on its instrument is not one of its trades.
 */
export class OrdersAwaitingFill {
  readonly #orders = new Map<string, {goneSince?: number; side: Side}>();

  constructor(working: readonly PendingOrder[]) {
    for (const order of working) {
      this.#orders.set(order.id, {side: order.side});
    }
  }

  /** Adds orders the strategy has working now, as a route reported them. */
  note(orders: readonly PendingOrder[]): void {
    for (const order of orders) {
      if (!this.#orders.has(order.id)) {
        this.#orders.set(order.id, {side: order.side});
      }
    }
  }

  /** Whether the fill is of one of the strategy's orders. */
  has(fill: Fill): boolean {
    return this.#orders.has(fill.order_id);
  }

  /** Whether the fill is of one of the strategy's orders; it is forgotten once heard. */
  claim(fill: Fill): boolean {
    return this.#orders.delete(fill.order_id);
  }

  /**
   * The sides the strategy has an order working on: still on the book, or gone from it too recently for
   * its fill to have been reported. Someone else's resting order is no reason to leave a holding
   * unguarded, so only the strategy's own count.
   */
  sidesWorking(open: readonly PendingOrder[], now: number): Set<Side> {
    const onTheBook = new Set(open.map(order => order.id));
    const sides = new Set<Side>();
    for (const [id, order] of this.#orders) {
      if (onTheBook.has(id)) {
        delete order.goneSince;
      } else {
        order.goneSince ??= now;
        if (now - order.goneSince >= FORGOTTEN_AFTER_MS) {
          this.#orders.delete(id);
          continue;
        }
      }
      if (order.goneSince === undefined || now - order.goneSince < FILL_REPORT_GRACE_IN_MS) {
        sides.add(order.side);
      }
    }
    return sides;
  }
}

/** What a candle strategy reads about its instrument, from one reading of the account. */
export function sessionStateOf(options: {
  awaiting: OrdersAwaitingFill;
  feeRates: FeeRate;
  now: number;
  pair: TradingPair;
  rules: TradingRules;
  snapshot: AccountSnapshot;
}): TradingSessionState {
  const {awaiting, feeRates, now, pair, rules, snapshot} = options;
  // Orders that could not be read are not orders gone: reading them so would end the fill-report grace.
  if (snapshot.unread.has(pair.asString('/'))) {
    throw new Error(`The orders on ${pair.asString('/')} could not be read, so nothing is decided on them.`);
  }
  const balances = sessionBalances(snapshot.balances, pair);
  const working = awaiting.sidesWorking(snapshot.openOrders.get(pair.asString('/')) ?? [], now);
  return {
    baseBalance: balances.base,
    baseBalanceOnHold: balances.baseOnHold,
    counterBalance: balances.counter,
    feeRates,
    hasOutstandingBuy: working.has(OrderSide.BUY),
    hasOutstandingSell: working.has(OrderSide.SELL),
    shortBase: balances.shortBase,
    tradingRules: rules,
  };
}
