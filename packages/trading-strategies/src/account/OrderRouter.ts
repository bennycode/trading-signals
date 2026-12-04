import {randomUUID} from 'node:crypto';
import Big from 'big.js';
import {OrderSide, OrderType} from '@typedtrader/exchange';
import type {Broker, Fill, PendingOrder, TradingPair} from '@typedtrader/exchange';
import type {AdviceExecutor} from '../trader/AdviceExecutor.js';
import {sameOrder} from '../trader/sameOrder.js';
import type {OrderAdvice} from '../trader/TradingSessionTypes.js';
import type {AccountLedger, AccountSnapshot, InstrumentTurn} from './AccountLedger.js';
import {CashPromises} from './CashPromises.js';
import type {JournalEntry, OrderJournal} from './OrderJournal.js';
import {canWaitFor, ExecutorCache, mayHaveLanded, ownedBase, UNANSWERED_FOR_MS, workingOrder} from './routing.js';

export type RouterBroker = Pick<
  Broker,
  | 'cancelOrderById'
  | 'findOrderByClientId'
  | 'getFeeRates'
  | 'getTradingRules'
  | 'placeLimitOrder'
  | 'placeMarketOrder'
  | 'placeStopOrder'
  | 'supportsClientOrderIds'
>;

/** An order a strategy wants working, in one of its slots on an instrument. */
export type DesiredOrder = {readonly advice: OrderAdvice; readonly slot: string};

/**
 * What became of a slot. `waiting` will be tried again on the strategy's next decision: there was no
 * cash for it yet, the market was shut, something on the instrument is still unresolved, or the slot's
 * order ended since the strategy decided, which makes the decision stale. `refused` will not succeed
 * however often it is tried.
 */
export type RouteOutcome = {readonly slot: string} & (
  | {readonly order: PendingOrder; readonly status: 'kept' | 'placed'}
  | {readonly status: 'cancelled'}
  | {readonly reason: Error; readonly status: 'refused' | 'waiting'}
);

const waiting = (slot: string, reason: string): RouteOutcome => ({reason: new Error(reason), slot, status: 'waiting'});

type Slot = {entry: JournalEntry; order?: PendingOrder};

/** The strategy's slots as the broker has them, after every journal entry was squared with it. */
type Reconciled = {
  /** Slots whose order ended since the strategy decided, so acting on its decision would be stale. */
  ended: Set<string>;
  slots: Map<string, Slot>;
  /** Slots with a placement or cancel that nothing has settled yet, which block the instrument. */
  unresolved: Set<string>;
};

/**
 * The only writer of orders on an account.
 *
 * A strategy says which orders it wants working on an instrument, one per named slot, and the router
 * makes the account match: an order already working for a slot is kept, a changed one is replaced, a
 * slot no longer wanted is cancelled. Saying the same thing twice places nothing twice.
 *
 * Every change to an instrument runs in that instrument's turn on the {@link AccountLedger}, which
 * also claims the instrument for the strategy, so two strategies can never trade the same one and a
 * slow placement on one instrument never holds up another. Each order is written to the
 * {@link OrderJournal} before it is sent, under a client order id where the broker keeps them.
 *
 * While anything on an instrument is unresolved, a placement whose answer was lost or a cancel not yet
 * seen to land, nothing else on it is changed: every slot waits until a reading settles it. That is
 * what keeps a lost answer from becoming a second order, and a cancel that has not landed from being
 * followed by a replacement that buys twice.
 *
 * It relies on the broker reporting cash held by resting orders as not spendable, which IBKR does not
 * do yet. Known limit: a buy sized in cash and cut down to the cash there was is placed smaller than
 * asked, and asking for it again replaces it.
 */
export class OrderRouter {
  readonly #broker: RouterBroker;
  readonly #journal: OrderJournal;
  readonly #ledger: AccountLedger;
  readonly #now: () => number;
  readonly #executors: ExecutorCache;
  readonly #promises = new CashPromises();

  constructor(options: {broker: RouterBroker; journal: OrderJournal; ledger: AccountLedger; now?: () => number}) {
    this.#broker = options.broker;
    this.#executors = new ExecutorCache(options.broker);
    this.#journal = options.journal;
    this.#ledger = options.ledger;
    this.#now = options.now ?? Date.now;
    this.#ledger.onFill(this.#onFill);
  }

  readonly #onFill = (fill: Fill): void => {
    this.#promises.filled(fill.order_id);
  };

  /** Makes the strategy's orders on the instrument the ones it asks for, slot by slot. */
  route(strategyId: string, pair: TradingPair, desired: readonly DesiredOrder[]): Promise<RouteOutcome[]> {
    const slotNames = desired.map(order => order.slot);
    if (new Set(slotNames).size !== slotNames.length) {
      return Promise.reject(new Error(`Each slot can hold one order, but ${slotNames.join(', ')} repeats one.`));
    }
    return this.#ledger.withInstrument(pair, async turn => {
      await turn.claim(strategyId);
      const snapshot = await turn.read();
      const state = await this.#reconcile(strategyId, pair, snapshot);
      if (state.unresolved.size > 0) {
        const affected = new Set([...state.slots.keys(), ...state.unresolved, ...slotNames]);
        return [...affected].map(slot => waiting(slot, `An order on ${pair.asString('/')} is still unresolved.`));
      }
      return this.#apply(turn, strategyId, pair, snapshot, state, desired);
    });
  }

  /** Squares every journal entry of the strategy on the instrument with what the broker has. */
  async #reconcile(strategyId: string, pair: TradingPair, snapshot: AccountSnapshot): Promise<Reconciled> {
    const instrument = pair.asString('/');
    const open = snapshot.openOrders.get(instrument) ?? [];
    const entries = (await this.#journal.entries(instrument)).filter(entry => entry.strategyId === strategyId);
    const linked = new Set(entries.map(entry => entry.orderId));
    const unaccounted = open.filter(order => !linked.has(order.id));
    const lost = entries.filter(entry => entry.status === 'placing' && !workingOrder(entry, open)).length;
    const state: Reconciled = {ended: new Set(), slots: new Map(), unresolved: new Set()};

    for (const entry of entries) {
      const working = workingOrder(entry, open);
      if (entry.status === 'cancelling') {
        await this.#reconcileCancel(pair, entry, working, state);
      } else if (working) {
        if (entry.status === 'placing') {
          await this.#write({...entry, orderId: working.id, status: 'placed'});
        }
        await this.#squarePromise(pair, entry, working);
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
    if (await this.#filledMeanwhile(pair, entry)) {
      state.ended.add(entry.slot);
    }
    await this.#forget(entry);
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
        await this.#write({...entry, orderId: found.order.id, status: 'placed'});
        await this.#squarePromise(pair, entry, found.order);
        state.slots.set(entry.slot, {entry, order: found.order});
      } else if (found?.kind === 'closed') {
        await this.#end(entry, state);
      } else if (expired) {
        await this.#forget(entry);
      } else {
        // Not received yet: a resend under the same id is safe, so the slot is free to settle.
        state.slots.set(entry.slot, {entry});
      }
      return;
    }
    const [only] = context.unaccounted;
    if (only && context.lost === 1 && context.unaccounted.length === 1) {
      await this.#write({...entry, orderId: only.id, status: 'placed'});
      await this.#squarePromise(pair, entry, only);
      state.slots.set(entry.slot, {entry, order: only});
    } else if (expired) {
      // Never arrived and already filled look the same, so the strategy decides again.
      await this.#end(entry, state);
    } else {
      state.unresolved.add(entry.slot);
    }
  }

  async #apply(
    turn: InstrumentTurn,
    strategyId: string,
    pair: TradingPair,
    snapshot: AccountSnapshot,
    state: Reconciled,
    desired: readonly DesiredOrder[]
  ): Promise<RouteOutcome[]> {
    const {executor, rules} = await this.#executors.for(pair);
    const owned = ownedBase(snapshot, pair);
    const wanted = new Set(desired.map(order => order.slot));
    const outcomes = new Map<string, RouteOutcome>();
    const toCancel = [...state.slots.values()].filter(slot => !wanted.has(slot.entry.slot));
    const toPlace: DesiredOrder[] = [];

    for (const order of desired) {
      const current = state.slots.get(order.slot);
      if (state.ended.has(order.slot)) {
        outcomes.set(
          order.slot,
          waiting(order.slot, `The order in slot "${order.slot}" ended since the strategy decided.`)
        );
      } else if (current?.order && sameOrder(order.advice, current.order, {ownedBase: owned, rules})) {
        outcomes.set(order.slot, {order: current.order, slot: order.slot, status: 'kept'});
      } else {
        if (current?.order) {
          toCancel.push(current);
        }
        toPlace.push(order);
      }
    }

    const blocked = await this.#cancelAndConfirm(turn, pair, toCancel, wanted, outcomes);
    // Once anything on the instrument is unresolved, nothing more is placed on it this time.
    let unresolved = blocked.size > 0;
    for (const order of toPlace) {
      if (blocked.has(order.slot)) {
        continue;
      }
      if (unresolved) {
        outcomes.set(order.slot, waiting(order.slot, `An order on ${pair.asString('/')} is still unresolved.`));
        continue;
      }
      const {outcome, uncertain} = await this.#place(strategyId, pair, executor, order, state.slots.get(order.slot));
      outcomes.set(order.slot, outcome);
      unresolved = uncertain;
    }
    return [...outcomes.values()];
  }

  /**
   * Cancels, then reads the instrument again to see each order gone. One still listed keeps its entry
   * as `cancelling` and blocks its slot, since a replacement sent now could fill beside it. One that
   * filled before the cancel landed makes the slot's decision stale. A dropped slot whose placement is
   * not yet received keeps its entry, so the order is cancelled once it turns up. Returns the slots
   * that cannot be placed this time.
   */
  async #cancelAndConfirm(
    turn: InstrumentTurn,
    pair: TradingPair,
    toCancel: readonly Slot[],
    wanted: ReadonlySet<string>,
    outcomes: Map<string, RouteOutcome>
  ): Promise<Set<string>> {
    const blocked = new Set<string>();
    const cancelling: JournalEntry[] = [];
    for (const {entry, order} of toCancel) {
      if (!order) {
        outcomes.set(
          entry.slot,
          waiting(entry.slot, `The order in slot "${entry.slot}" cannot be cancelled until it is found.`)
        );
        continue;
      }
      // The intent is kept before the request, so a lost answer or a crash still finds it next time.
      const marked: JournalEntry = {...entry, orderId: order.id, status: 'cancelling'};
      await this.#write(marked);
      cancelling.push(marked);
      await this.#broker.cancelOrderById(pair, order.id);
    }
    if (cancelling.length === 0) {
      return blocked;
    }
    const open = (await turn.read()).openOrders.get(pair.asString('/')) ?? [];
    for (const entry of cancelling) {
      if (workingOrder(entry, open)) {
        blocked.add(entry.slot);
        outcomes.set(entry.slot, waiting(entry.slot, `The order in slot "${entry.slot}" has not left the book yet.`));
        continue;
      }
      const filled = await this.#filledMeanwhile(pair, entry);
      await this.#forget(entry);
      if (!wanted.has(entry.slot)) {
        outcomes.set(entry.slot, {slot: entry.slot, status: 'cancelled'});
      } else if (filled) {
        blocked.add(entry.slot);
        outcomes.set(
          entry.slot,
          waiting(entry.slot, `The order in slot "${entry.slot}" filled before it was replaced.`)
        );
      }
    }
    return blocked;
  }

  /**
   * Whether an order filled, wholly or in part, before the cancel reached the broker: a venue may
   * answer a cancel for an order it has just filled without saying so. Only a broker that keeps client
   * order ids can be asked.
   */
  async #filledMeanwhile(pair: TradingPair, entry: JournalEntry): Promise<boolean> {
    if (!this.#broker.supportsClientOrderIds) {
      return false;
    }
    const state = await this.#broker.findOrderByClientId(pair, entry.clientOrderId);
    return state !== undefined && new Big(state.filledSize).gt(0);
  }

  /** Places one slot's order. `uncertain` is set when it may or may not have reached the broker. */
  async #place(
    strategyId: string,
    pair: TradingPair,
    executor: AdviceExecutor,
    desired: DesiredOrder,
    current: Slot | undefined
  ): Promise<{outcome: RouteOutcome; uncertain: boolean}> {
    const {advice, slot} = desired;
    // A placement not yet received is resent under the id it was first sent with, accepted only once.
    const resend = current && !current.order ? current.entry : undefined;
    const entry: JournalEntry = resend ?? {
      clientOrderId: `${strategyId}.${slot}.${randomUUID().slice(0, 13)}`,
      instrument: pair.asString('/'),
      slot,
      status: 'placing',
      strategyId,
      writtenAt: this.#now(),
    };
    // A resend takes the place of its first attempt's promise rather than adding a second.
    this.#promises.settle(entry.clientOrderId);
    let needed = new Big(0);
    const {release, spendable} = await this.#ledger.takeSpendable(pair, available => {
      needed = executor.counterNeeded(advice, available);
      return needed;
    });
    const buying = advice.side === OrderSide.BUY;
    if (buying && (needed.gt(spendable.counter) || spendable.counter.eq(0))) {
      // A resend keeps its entry and its cash: the first attempt is not known to have failed.
      if (resend) {
        this.#promises.keep(entry.clientOrderId, release);
      } else {
        release();
      }
      return {
        outcome: waiting(slot, `Slot "${slot}" needs ${needed.toFixed()} ${pair.counter} that is not free.`),
        uncertain: resend !== undefined,
      };
    }
    try {
      // Written again on a resend too, so the bound on an unanswered order counts from the latest send.
      await this.#write(entry);
    } catch (error) {
      release();
      throw error;
    }

    const naming = this.#broker.supportsClientOrderIds ? {clientOrderId: entry.clientOrderId} : {};
    const outcome = await executor.execute(advice, spendable, naming);
    // A market buy for a quantity names no price, so the broker cannot hold its cash; the router does.
    const unpriced = advice.type === OrderType.MARKET && buying && advice.amountIn === 'base';

    if (outcome.status === 'PLACED') {
      if (unpriced) {
        this.#promises.keep(entry.clientOrderId, release, outcome.order.id);
      } else {
        release();
      }
      await this.#write({...entry, orderId: outcome.order.id, status: 'placed'});
      return {outcome: {order: outcome.order, slot, status: 'placed'}, uncertain: false};
    }

    const landed = mayHaveLanded(outcome.error);
    // A buy that may have landed keeps its cash until it is found or known never to have arrived.
    if (landed && buying) {
      this.#promises.keep(entry.clientOrderId, release);
    } else {
      release();
    }
    // An answer that never came, or a resend refused, may still mean an order arrived: the entry stays.
    if (!landed && !resend) {
      await this.#journal.remove(entry);
    }
    return {
      outcome: {reason: outcome.error, slot, status: canWaitFor(outcome.error) ? 'waiting' : 'refused'},
      uncertain: landed || resend !== undefined,
    };
  }

  /**
   * Squares the cash promised to an order now seen on the book with what the broker counts. A priced
   * order is counted by the broker, so its promise is released; an unpriced one keeps it, and after a
   * restart, when nothing was promised for it, it is promised again before any other buy is sized.
   */
  async #squarePromise(pair: TradingPair, entry: JournalEntry, order: PendingOrder): Promise<void> {
    const unpriced = order.type === OrderType.MARKET && order.side === OrderSide.BUY && !order.sizeInCounter;
    if (!unpriced) {
      this.#promises.settle(entry.clientOrderId);
    } else if (this.#promises.has(entry.clientOrderId)) {
      this.#promises.link(entry.clientOrderId, order.id);
    } else {
      const {release} = await this.#ledger.takeSpendable(pair, spendable => spendable.counter);
      this.#promises.keep(entry.clientOrderId, release, order.id);
    }
  }

  #write(entry: JournalEntry): Promise<void> {
    return this.#journal.write({...entry, writtenAt: this.#now()});
  }

  /** The slot's order ended since the strategy decided. */
  async #end(entry: JournalEntry, state: Reconciled): Promise<void> {
    state.ended.add(entry.slot);
    await this.#forget(entry);
  }

  async #forget(entry: JournalEntry): Promise<void> {
    this.#promises.settle(entry.clientOrderId);
    await this.#journal.remove(entry);
  }
}
