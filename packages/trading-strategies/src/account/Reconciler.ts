import Big from 'big.js';
import type {Broker, PendingOrder, TradingPair} from '@typedtrader/exchange';
import type {AccountSnapshot} from './AccountLedger.js';
import type {CashPromises} from './CashPromises.js';
import type {JournalEntry, OrderJournal} from './OrderJournal.js';
import {FORGOTTEN_AFTER_MS} from './fillGrace.js';
import {UNANSWERED_FOR_MS, workingOrder} from './routing.js';

export type Slot = {entry: JournalEntry; order?: PendingOrder};

/** The strategy's slots as the broker has them, after every journal entry was squared with it. */
export type Reconciled = {
  /** Slots whose order ended since the last route, with that order's id where the broker gave one. */
  ended: Map<string, string | undefined>;
  slots: Map<string, Slot>;
  /** Slots with a placement or cancel that nothing has settled yet, which block the instrument. */
  unresolved: Set<string>;
};

/**
 * Squares the journal with the broker: which order each slot has working, which slots' orders ended
 * since the strategy decided, and which are still unresolved because an answer was lost or a cancel
 * has not been seen to land.
 */
export class Reconciler {
  readonly #broker: Pick<Broker, 'cancelOrderById' | 'findOrderByClientId' | 'supportsClientOrderIds'>;
  readonly #journal: OrderJournal;
  readonly #promises: CashPromises;
  readonly #now: () => number;
  /**
   * Broker ids of placements whose answer was lost and that turned out to have finished, by the strategy
   * that placed them. Their journal entries are gone, but a fill of theirs may still be on its way.
   */
  readonly #recovered = new Map<string, {at: number; strategyId: string}>();

  constructor(options: {
    broker: Pick<Broker, 'cancelOrderById' | 'findOrderByClientId' | 'supportsClientOrderIds'>;
    journal: OrderJournal;
    now: () => number;
    promises: CashPromises;
  }) {
    this.#broker = options.broker;
    this.#journal = options.journal;
    this.#now = options.now;
    this.#promises = options.promises;
  }

  /** Whether the order is one of the strategy's, working or ended, once its journal is squared with the broker. */
  async placed(strategyId: string, pair: TradingPair, snapshot: AccountSnapshot, orderId: string): Promise<boolean> {
    const {ended, slots} = await this.reconcile(strategyId, pair, snapshot);
    return (
      [...slots.values()].some(slot => slot.order?.id === orderId) ||
      [...ended.values()].includes(orderId) ||
      this.#recovered.get(orderId)?.strategyId === strategyId
    );
  }

  /** Squares every journal entry of the strategy on the instrument with what the broker has. */
  async reconcile(strategyId: string, pair: TradingPair, snapshot: AccountSnapshot): Promise<Reconciled> {
    const instrument = pair.asString('/');
    const open = snapshot.openOrders.get(instrument) ?? [];
    const entries = (await this.#journal.entries(instrument)).filter(entry => entry.strategyId === strategyId);
    const linked = new Set(entries.map(entry => entry.orderId));
    const unaccounted = open.filter(order => !linked.has(order.id));
    const lost = entries.filter(entry => entry.status === 'placing' && !workingOrder(entry, open)).length;
    const state: Reconciled = {ended: new Map(), slots: new Map(), unresolved: new Set()};

    for (const entry of entries) {
      const working = workingOrder(entry, open);
      if (entry.status === 'cancelling') {
        await this.#reconcileCancel(pair, entry, working, state);
      } else if (working) {
        if (entry.status === 'placing') {
          await this.write({...entry, orderId: working.id, status: 'placed'});
        }
        this.#promises.settle(entry.clientOrderId);
        state.slots.set(entry.slot, {entry, order: working});
      } else if (entry.status === 'placed') {
        await this.#end(entry, state);
      } else {
        await this.#reconcileLost(pair, entry, {lost, unaccounted}, state);
      }
    }
    return state;
  }

  /** A cancel is settled once the order has left the book; until then it is sent again. */
  async #reconcileCancel(
    pair: TradingPair,
    entry: JournalEntry,
    working: PendingOrder | undefined,
    state: Reconciled
  ): Promise<void> {
    if (working) {
      await this.#broker.cancelOrderById(pair, working.id);
      state.unresolved.add(entry.slot);
      return;
    }
    if (await this.filledMeanwhile(pair, entry)) {
      state.ended.set(entry.slot, entry.orderId);
    }
    await this.forget(entry);
  }

  /**
   * Where an order went whose placement never got an answer. With client order ids the broker is asked
   * by the id: still working, finished, or not received, in which case sending it again under that id
   * is safe. Without them, the order on the instrument that no slot accounts for is the one, but only
   * when exactly one placement is lost and exactly one order is unaccounted for. Anything else holds
   * the instrument, for at most {@link UNANSWERED_FOR_MS}, after which the order is taken never to have
   * arrived.
   */
  async #reconcileLost(
    pair: TradingPair,
    entry: JournalEntry,
    context: {lost: number; unaccounted: readonly PendingOrder[]},
    state: Reconciled
  ): Promise<void> {
    const expired = this.#now() - entry.writtenAt > UNANSWERED_FOR_MS;
    if (this.#broker.supportsClientOrderIds) {
      const found = await this.#broker.findOrderByClientId(pair, entry.clientOrderId);
      if (found?.kind === 'open') {
        await this.write({...entry, orderId: found.order.id, status: 'placed'});
        this.#promises.settle(entry.clientOrderId);
        state.slots.set(entry.slot, {entry, order: found.order});
      } else if (found?.kind === 'closed') {
        // Ended without an id, so the decision that never saw it counts as stale; its fills still match.
        this.#remember(found.orderId, entry.strategyId);
        await this.#end(entry, state);
      } else if (expired) {
        // Not found in all that time: taken never to have arrived, and the strategy decides again.
        await this.#end(entry, state);
      } else {
        // Not received yet: a resend under the same id is safe, so the slot may settle, alone.
        state.slots.set(entry.slot, {entry});
      }
      return;
    }
    const [only] = context.unaccounted;
    if (only && context.lost === 1 && context.unaccounted.length === 1) {
      await this.write({...entry, orderId: only.id, status: 'placed'});
      this.#promises.settle(entry.clientOrderId);
      state.slots.set(entry.slot, {entry, order: only});
    } else if (expired) {
      // Never arrived and already filled look the same, so the strategy decides again.
      await this.#end(entry, state);
    } else {
      state.unresolved.add(entry.slot);
    }
  }

  /**
   * Whether an order filled, wholly or in part, before the cancel reached the broker: a venue may
   * answer a cancel for an order it has just filled without saying so. Only a broker that keeps client
   * order ids can be asked.
   */
  async filledMeanwhile(pair: TradingPair, entry: JournalEntry): Promise<boolean> {
    if (!this.#broker.supportsClientOrderIds) {
      return false;
    }
    const state = await this.#broker.findOrderByClientId(pair, entry.clientOrderId);
    return state !== undefined && new Big(state.filledSize).gt(0);
  }

  /**
   * Makes an order placed by hand the strategy's own, so that replacing it is confirmed, survives a
   * restart and is undone when refused, like any order the strategy placed itself.
   */
  adopt(strategyId: string, pair: TradingPair, slot: string, order: PendingOrder): Promise<void> {
    return this.write({
      // The order's own id where it has one, since a fill just before its cancel is found by it.
      clientOrderId: order.clientOrderId ?? `${strategyId}.${slot}.${order.id}`,
      instrument: pair.asString('/'),
      orderId: order.id,
      slot,
      status: 'placed',
      strategyId,
      writtenAt: this.#now(),
    });
  }

  /** Places one slot's order. `uncertain` is set when it may or may not have reached the broker. */
  write(entry: JournalEntry): Promise<void> {
    return this.#journal.write({...entry, writtenAt: this.#now()});
  }

  #remember(orderId: string, strategyId: string): void {
    const now = this.#now();
    for (const [id, {at}] of this.#recovered) {
      if (now - at >= FORGOTTEN_AFTER_MS) {
        this.#recovered.delete(id);
      }
    }
    this.#recovered.set(orderId, {at: now, strategyId});
  }

  /** The slot's order ended since the last route. */
  async #end(entry: JournalEntry, state: Reconciled): Promise<void> {
    state.ended.set(entry.slot, entry.orderId);
    await this.forget(entry);
  }

  async forget(entry: JournalEntry): Promise<void> {
    this.#promises.settle(entry.clientOrderId);
    await this.#journal.remove(entry);
  }
}
