import type {Balance, PendingOrder} from '@typedtrader/exchange';

/** One reading of the account, taken at one moment. */
export type AccountSnapshot = {
  readonly balances: readonly Balance[];
  /** The open orders of every instrument the ledger follows, by `pair.asString('/')`. */
  readonly openOrders: ReadonlyMap<string, readonly PendingOrder[]>;
  /**
   * Followed instruments whose orders could not be read in time, by `pair.asString('/')`. They are
   * missing from `openOrders`, which says nothing about whether orders are working in them.
   */
  readonly unread: ReadonlySet<string>;
};
