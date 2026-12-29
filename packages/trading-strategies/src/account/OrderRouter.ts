import {randomUUID} from 'node:crypto';
import Big from 'big.js';
import {OrderSide, TradingPair} from '@typedtrader/exchange';
import type {Broker, PendingOrder} from '@typedtrader/exchange';
import type {AdviceExecutor} from '../trader/AdviceExecutor.js';
import {sameOrder} from '../trader/sameOrder.js';
import type {OrderAdvice} from '../trader/TradingSessionTypes.js';
import type {AccountLedger, InstrumentTurn} from './AccountLedger.js';
import type {AccountSnapshot} from './AccountSnapshot.js';
import {CashPromises} from './CashPromises.js';
import {Reconciler, type Reconciled, type Slot} from './Reconciler.js';
import type {JournalEntry, OrderJournal} from './OrderJournal.js';
import {restoreStop, type Placement} from './restoreStop.js';
import {
  canWaitFor,
  dropKnownEnds,
  mayHaveLanded,
  namesNoPrice,
  ownedBase,
  tradedByHand,
  workingOrder,
} from './routing.js';
import {ExecutorCache} from './ExecutorCache.js';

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
  readonly #reconciler: Reconciler;

  constructor(options: {broker: RouterBroker; journal: OrderJournal; ledger: AccountLedger; now?: () => number}) {
    this.#broker = options.broker;
    this.#executors = new ExecutorCache(options.broker);
    this.#journal = options.journal;
    this.#ledger = options.ledger;
    this.#now = options.now ?? Date.now;
    this.#reconciler = new Reconciler({
      broker: options.broker,
      journal: options.journal,
      now: this.#now,
      promises: this.#promises,
    });
  }

  #started: Promise<void> | undefined;

  /**
   * Promises again the cash of every buy that may still be on its way, across the account, before any
   * other buy is sized. Run once, by the first route; a failed start is tried again by the next one.
   */
  start(): Promise<void> {
    this.#started ??= this.#restorePromises().catch((error: unknown) => {
      this.#started = undefined;
      throw error;
    });
    return this.#started;
  }

  async #restorePromises(): Promise<void> {
    for (const entry of await this.#journal.all()) {
      if (entry.status === 'placing' && entry.reserved !== undefined && !this.#promises.has(entry.clientOrderId)) {
        const pair = TradingPair.fromString(entry.instrument, '/');
        const amount = new Big(entry.reserved);
        const {release} = await this.#ledger.takeSpendable(pair, () => amount);
        this.#promises.add(entry.clientOrderId, amount, release);
      }
    }
  }

  /**
   * Gives the instrument up for another strategy once the strategy holds none of it, has no order in
   * it, and has nothing in it the journal has not settled: an order whose answer was lost may still land.
   */
  /**
   * Forgets a strategy removed for good: its journal entries and its instruments. Orders it left
   * working stay with the broker and are nobody's from then on, like orders placed by hand.
   */
  async forget(strategyId: string): Promise<void> {
    const unresolved = new Set<string>();
    for (const entry of await this.#journal.all()) {
      if (entry.strategyId !== strategyId) {
        continue;
      }
      // A placement whose answer never came may still land: its entry, cash and instrument stay put.
      if (entry.status === 'placing') {
        unresolved.add(entry.instrument);
        continue;
      }
      await this.#ledger.withInstrument(TradingPair.fromString(entry.instrument, '/'), async () => {
        this.#promises.settle(entry.clientOrderId);
        await this.#journal.remove(entry);
      });
    }
    await this.#ledger.disown(strategyId, unresolved);
  }

  /**
   * Whether the strategy placed the order. The journal is squared with the broker first, so a placement
   * whose answer was lost is found by its client order id, and the cash held for it is let go once it
   * turns out to have filled.
   */
  placedBy(strategyId: string, pair: TradingPair, orderId: string): Promise<boolean> {
    return this.#ledger.withInstrument(pair, async turn =>
      this.#reconciler.placed(strategyId, pair, await turn.read(), orderId)
    );
  }

  /** {@link Reconciler.adopt} */
  adopt(strategyId: string, pair: TradingPair, slot: string, order: PendingOrder): Promise<void> {
    return this.#reconciler.adopt(strategyId, pair, slot, order);
  }

  releaseIfIdle(strategyId: string, pair: TradingPair): Promise<void> {
    return this.#ledger.withInstrument(pair, async turn => {
      if (!(await this.journals(strategyId, pair))) {
        await turn.releaseIfIdle(strategyId);
      }
    });
  }

  /** Whether the journal names an order of the strategy on the instrument, working or on its way. */
  async journals(strategyId: string, pair: TradingPair): Promise<boolean> {
    const entries = await this.#journal.entries(pair.asString('/'));
    return entries.some(entry => entry.strategyId === strategyId);
  }

  /**
   * Makes the strategy's orders on the instrument the ones it asks for, slot by slot.
   *
   * `decidedOn` is the reading the strategy decided from. An order that ended since the last route makes
   * the decision stale, unless that reading already showed it gone: then the strategy decided knowing.
   * `stillWanted` is asked when the instrument's turn begins, which can be a while after the route was
   * asked for; a route no longer wanted then changes nothing.
   */
  async route(
    strategyId: string,
    pair: TradingPair,
    desired: readonly DesiredOrder[],
    options: {decidedOn?: AccountSnapshot; stillWanted?: () => boolean} = {}
  ): Promise<RouteOutcome[]> {
    const {decidedOn, stillWanted = () => true} = options;
    const slotNames = desired.map(order => order.slot);
    if (new Set(slotNames).size !== slotNames.length) {
      throw new Error(`Each slot can hold one order, but ${slotNames.join(', ')} repeats one.`);
    }
    await this.start();
    return this.#ledger.withInstrument(pair, async turn => {
      if (!stillWanted()) {
        return [];
      }
      /*
       * Orders or a position on an instrument nobody owns are someone's by hand; a strategy taking it
       * over would sell what they bought along with its own. Owners are loaded first, so a strategy's
       * own instrument is never mistaken for one nobody owns.
       */
      await this.#ledger.start();
      const unowned = this.#ledger.ownerOf(pair) === undefined && desired.length > 0;
      if (unowned && tradedByHand(await turn.read(), pair)) {
        return slotNames.map(slot => waiting(slot, `${pair.asString('/')} is traded by hand.`));
      }
      await turn.claim(strategyId);
      const snapshot = await turn.read();
      const state = await this.#reconciler.reconcile(strategyId, pair, snapshot);
      dropKnownEnds(state.ended, decidedOn?.openOrders.get(pair.asString('/')));
      if (state.unresolved.size > 0) {
        const affected = new Set([...state.slots.keys(), ...state.unresolved, ...slotNames]);
        return [...affected].map(slot => waiting(slot, `An order on ${pair.asString('/')} is still unresolved.`));
      }
      return this.#apply(turn, strategyId, pair, snapshot, state, desired);
    });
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
    // A placement not yet received may still land, so only its own resend may happen beside it.
    const resending = new Set([...state.slots.values()].filter(slot => !slot.order).map(slot => slot.entry.slot));
    const toCancel = resending.size > 0 ? [] : [...state.slots.values()].filter(slot => !wanted.has(slot.entry.slot));
    const toPlace: DesiredOrder[] = [];

    for (const order of desired) {
      const current = state.slots.get(order.slot);
      if (resending.size > 0 && !resending.has(order.slot)) {
        outcomes.set(order.slot, waiting(order.slot, `An order on ${pair.asString('/')} is still unresolved.`));
      } else if (state.ended.has(order.slot)) {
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

    for (const slot of resending) {
      if (!wanted.has(slot)) {
        outcomes.set(slot, waiting(slot, `The order in slot "${slot}" cannot be cancelled until it is found.`));
      }
    }
    const blocked = await this.#cancelAndConfirm(turn, pair, toCancel, wanted, outcomes, state);
    // An order that ended since the strategy decided makes the whole decision stale, renamed slots too.
    for (const order of toPlace) {
      if (state.ended.size > 0 && !blocked.has(order.slot)) {
        blocked.add(order.slot);
        outcomes.set(
          order.slot,
          waiting(order.slot, `An order on ${pair.asString('/')} ended since the strategy decided.`)
        );
      }
    }
    // Once anything on the instrument is unresolved, nothing more is placed on it this time.
    let unresolved = blocked.size > 0 && state.ended.size === 0;
    for (const order of toPlace) {
      if (blocked.has(order.slot)) {
        continue;
      }
      if (unresolved) {
        outcomes.set(order.slot, waiting(order.slot, `An order on ${pair.asString('/')} is still unresolved.`));
        continue;
      }
      const place = (wanted: DesiredOrder, slot?: Slot) => this.#place(strategyId, pair, executor, wanted, slot);
      const current = state.slots.get(order.slot);
      const {outcome, uncertain} = await restoreStop(current?.order, await place(order, current), place);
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
    outcomes: Map<string, RouteOutcome>,
    stale: Reconciled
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
      await this.#reconciler.write(marked);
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
      const filled = await this.#reconciler.filledMeanwhile(pair, entry);
      await this.#reconciler.forget(entry);
      if (filled) {
        // Whatever the slot, a fill the strategy did not know of makes its whole decision stale.
        stale.ended.set(entry.slot, entry.orderId);
      }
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

  async #place(
    strategyId: string,
    pair: TradingPair,
    executor: AdviceExecutor,
    desired: DesiredOrder,
    current: Slot | undefined
  ): Promise<Placement> {
    const {advice, slot} = desired;
    // A placement not yet received is resent under the id it was first sent with, accepted only once.
    const resend = current && !current.order ? current.entry : undefined;
    const entry: JournalEntry = resend ?? {
      // Kept well inside every venue's limit on client order ids, however long the slot's name.
      clientOrderId: `${strategyId}.${slot.slice(0, 40)}.${randomUUID().slice(0, 13)}`,
      instrument: pair.asString('/'),
      slot,
      status: 'placing',
      strategyId,
      writtenAt: this.#now(),
    };
    const buying = advice.side === OrderSide.BUY;
    if (namesNoPrice(advice)) {
      return {
        outcome: {
          reason: new Error(
            `A market buy sized in shares names no price, so its cost cannot be held. Size slot "${slot}" in cash, give it a limit or an expected price.`
          ),
          slot,
          status: 'refused',
        },
        uncertain: false,
      };
    }
    // A resend's first attempt may still land, so its promise stays and only what more is needed is added.
    const prior = this.#promises.amountOf(entry.clientOrderId);
    let needed = new Big(0);
    let free = new Big(0);
    const {release, spendable} = await this.#ledger.takeSpendable(pair, available => {
      free = available.counter.plus(prior);
      needed = executor.counterNeeded(advice, {...available, counter: free});
      return needed.gt(prior) ? needed.minus(prior) : new Big(0);
    });
    if (buying && (needed.gt(free) || free.eq(0))) {
      release();
      return {
        outcome: waiting(slot, `Slot "${slot}" needs ${needed.toFixed()} ${pair.counter} that is not free.`),
        uncertain: resend !== undefined,
      };
    }
    const promised = needed.gt(prior) ? needed : prior;
    try {
      /*
       * Written again on a resend too, so the bound on an unanswered order counts from the latest send, and
       * with the cash promised to it, so a restart can promise it again.
       */
      await this.#reconciler.write({...entry, ...(buying ? {reserved: promised.toFixed()} : {})});
    } catch (error) {
      release();
      throw error;
    }

    const naming = this.#broker.supportsClientOrderIds ? {clientOrderId: entry.clientOrderId} : {};
    const outcome = await executor.execute(advice, {...spendable, counter: free}, naming);

    if (outcome.status === 'PLACED') {
      // The broker holds a priced order's cash itself from now on.
      release();
      this.#promises.settle(entry.clientOrderId);
      await this.#reconciler.write({...entry, orderId: outcome.order.id, status: 'placed'});
      return {outcome: {order: outcome.order, slot, status: 'placed'}, uncertain: false};
    }

    const landed = mayHaveLanded(outcome.error);
    // A buy that may have landed keeps its cash until it is found or known never to have arrived.
    if (landed && buying) {
      this.#promises.add(entry.clientOrderId, needed.gt(prior) ? needed.minus(prior) : new Big(0), release);
    } else {
      release();
    }
    // An answer that never came, or a resend refused, may still mean an order arrived: the entry stays.
    if (!landed && !resend) {
      await this.#journal.remove(entry);
    }
    return {
      outcome: {reason: outcome.error, slot, status: canWaitFor(outcome.error, desired.advice) ? 'waiting' : 'refused'},
      uncertain: landed || resend !== undefined,
    };
  }
}
