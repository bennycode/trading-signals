import Big from 'big.js';
import {OrderPosition} from '@typedtrader/exchange';
import type {PendingOrder, TradingPair} from '@typedtrader/exchange';
import {OrderSizeBelowMinimumError} from '../trader/OrderSizeBelowMinimumError.js';
import type {AccountSnapshot} from './AccountLedger.js';
import type {JournalEntry} from './OrderJournal.js';

/** How long a placement nobody can find holds its instrument before it is taken never to have arrived. */
export const UNANSWERED_FOR_MS = 5 * 60_000;
const WAITING = /insufficient|buying power|market is closed|market closed|not open|halted|outside .*hours/i;
/** A venue refusing an id it has already seen: the order sent under it exists. */
const DUPLICATE_ID = /client.?order.?id.*(unique|taken|exists|duplicate)|duplicate.*client/i;

/**
 * Whether the request may have reached the broker even though it failed: a timeout, a server error,
 * a venue that says so itself (IBKR), or a refusal of a client order id that is already in use.
 */
export function mayHaveLanded(error: Error): boolean {
  const status = 'status' in error && typeof error.status === 'number' ? error.status : undefined;
  return (
    status === 0 ||
    (status !== undefined && status >= 500) ||
    error.name === 'IbkrAmbiguousOrderError' ||
    DUPLICATE_ID.test(error.message)
  );
}

export function canWaitFor(error: Error): boolean {
  return error instanceof OrderSizeBelowMinimumError || mayHaveLanded(error) || WAITING.test(error.message);
}

export function ownedBase(snapshot: AccountSnapshot, pair: TradingPair): Big {
  const held = snapshot.balances.find(balance => balance.currency === pair.base);
  return held && held.position === OrderPosition.LONG ? new Big(held.available).plus(held.hold) : new Big(0);
}

export function workingOrder(entry: JournalEntry, open: readonly PendingOrder[]): PendingOrder | undefined {
  return open.find(
    order =>
      order.id === entry.orderId || (order.clientOrderId !== undefined && order.clientOrderId === entry.clientOrderId)
  );
}
