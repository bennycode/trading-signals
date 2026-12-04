import {randomUUID} from 'node:crypto';
import Big from 'big.js';
import {OrderPosition, OrderSide, OrderType} from '@typedtrader/exchange';
import type {Broker, Fill, PendingOrder, TradingPair, TradingRules} from '@typedtrader/exchange';
import {AdviceExecutor} from '../trader/AdviceExecutor.js';
import {OrderSizeBelowMinimumError} from '../trader/OrderSizeBelowMinimumError.js';
import {sameOrder} from '../trader/sameOrder.js';
import type {OrderAdvice} from '../trader/TradingSessionTypes.js';
import type {AccountLedger, AccountSnapshot} from './AccountLedger.js';
import type {JournalEntry, OrderJournal} from './OrderJournal.js';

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
 * cash for it yet, the market was shut, an earlier placement is still unresolved, or the slot's order
 * ended since the strategy decided, which makes the decision stale. `refused` will not succeed however
 * often it is tried.
 */
export type RouteOutcome = {readonly slot: string} & (
  | {readonly order: PendingOrder; readonly status: 'kept' | 'placed'}
  | {readonly status: 'cancelled'}
  | {readonly reason: Error; readonly status: 'refused' | 'waiting'}
);

const WAITING = /insufficient|buying power|market is closed|market closed|not open|halted|outside .*hours/i;
/** A venue refusing an id it has already seen: the order sent under it exists. */
const DUPLICATE_ID = /client.?order.?id.*(unique|taken|exists|duplicate)|duplicate.*client/i;

/**
 * Whether the request may have reached the broker even though it failed: a timeout, a server error,
 * a venue that says so itself (IBKR), or a refusal of a client order id that is already in use.
 */
function mayHaveLanded(error: Error): boolean {
  const status = 'status' in error && typeof error.status === 'number' ? error.status : undefined;
  return (
    status === 0 ||
    (status !== undefined && status >= 500) ||
    error.name === 'IbkrAmbiguousOrderError' ||
    DUPLICATE_ID.test(error.message)
  );
}

function canWaitFor(error: Error): boolean {
  return error instanceof OrderSizeBelowMinimumError || mayHaveLanded(error) || WAITING.test(error.message);
}

function ownedBase(snapshot: AccountSnapshot, pair: TradingPair): Big {
  const held = snapshot.balances.find(balance => balance.currency === pair.base);
  return held && held.position === OrderPosition.LONG ? new Big(held.available).plus(held.hold) : new Big(0);
}

const waiting = (slot: string, reason: string): RouteOutcome => ({reason: new Error(reason), slot, status: 'waiting'});

type Slot = {entry: JournalEntry; order?: PendingOrder};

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
 * {@link OrderJournal} before it is sent, under a client order id where the broker keeps them, so a
 * placement whose answer was lost is found again rather than sent twice.
 *
 * Known limit: a buy sized in cash and cut down to the cash there was is placed smaller than asked,
 * and asking for it again replaces it, since the order on the book no longer matches the request.
 */
export class OrderRouter {
  readonly #broker: RouterBroker;
  readonly #journal: OrderJournal;
  readonly #ledger: AccountLedger;
  readonly #executors = new Map<string, Promise<{executor: AdviceExecutor; rules: TradingRules}>>();
  /** Cash promised to orders the broker cannot price yet, by order id, until each fills or ends. */
  readonly #unpriced = new Map<string, {instrument: string; release: () => void}>();

  constructor(options: {broker: RouterBroker; journal: OrderJournal; ledger: AccountLedger}) {
    this.#broker = options.broker;
    this.#journal = options.journal;
    this.#ledger = options.ledger;
    this.#ledger.onFill(this.#onFill);
  }

  readonly #onFill = (fill: Fill): void => {
    this.#unpriced.get(fill.order_id)?.release();
    this.#unpriced.delete(fill.order_id);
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
      const {ended, slots} = await this.#currentSlots(strategyId, pair, snapshot);
      const outcomes: RouteOutcome[] = [];
      const wanted = new Set(slotNames);

      for (const [slot, current] of slots) {
        if (!wanted.has(slot)) {
          outcomes.push(await this.#withdraw(current, slot));
        }
      }
      for (const order of desired) {
        const current = slots.get(order.slot);
        if (ended.has(order.slot)) {
          outcomes.push(waiting(order.slot, `The order in slot "${order.slot}" ended since the strategy decided.`));
        } else if (
          current &&
          !current.order &&
          current.entry.status === 'placing' &&
          !this.#broker.supportsClientOrderIds
        ) {
          outcomes.push(waiting(order.slot, `An earlier order in slot "${order.slot}" is still unaccounted for.`));
        } else {
          outcomes.push(await this.#settle(strategyId, pair, snapshot, order, current));
        }
      }
      return outcomes;
    });
  }

  /**
   * The strategy's slots on the instrument with the order working in each, and the slots whose order
   * has ended since the last route: filled, cancelled, or never sent.
   */
  async #currentSlots(
    strategyId: string,
    pair: TradingPair,
    snapshot: AccountSnapshot
  ): Promise<{ended: Set<string>; slots: Map<string, Slot>}> {
    const instrument = pair.asString('/');
    const open = snapshot.openOrders.get(instrument) ?? [];
    this.#releaseEndedUnpriced(instrument, open);

    const entries = (await this.#journal.entries(instrument)).filter(entry => entry.strategyId === strategyId);
    const linked = new Set(entries.map(entry => entry.orderId));
    const unaccounted = open.filter(order => !linked.has(order.id));
    const lost = entries.filter(entry => entry.status === 'placing');
    const slots = new Map<string, Slot>();
    const ended = new Set<string>();

    for (const entry of entries) {
      const working = open.find(
        order =>
          order.id === entry.orderId ||
          (order.clientOrderId !== undefined && order.clientOrderId === entry.clientOrderId)
      );
      if (working) {
        slots.set(entry.slot, {entry, order: working});
      } else if (entry.status === 'placed') {
        await this.#journal.remove(entry);
        ended.add(entry.slot);
      } else {
        await this.#recover(pair, entry, {lost: lost.length, unaccounted}, slots, ended);
      }
    }
    return {ended, slots};
  }

  /**
   * Where an order went whose placement never got an answer. With client order ids the broker is asked
   * by the id: still working, finished, or not received, which makes sending it again under the same
   * id safe. Without them, the order on the instrument that no slot accounts for is the one, but only
   * when exactly one placement is lost and exactly one order is unaccounted for, so it cannot be
   * matched to the wrong slot. With no order unaccounted for, it either never arrived or already
   * filled, which cannot be told apart, so the slot waits for the strategy to decide again. Otherwise
   * the entry stays until it can be matched.
   */
  async #recover(
    pair: TradingPair,
    entry: JournalEntry,
    context: {lost: number; unaccounted: readonly PendingOrder[]},
    slots: Map<string, Slot>,
    ended: Set<string>
  ): Promise<void> {
    if (this.#broker.supportsClientOrderIds) {
      const state = await this.#broker.findOrderByClientId(pair, entry.clientOrderId);
      if (state?.kind === 'open') {
        await this.#journal.write({...entry, orderId: state.order.id, status: 'placed'});
        slots.set(entry.slot, {entry, order: state.order});
      } else if (state?.kind === 'closed') {
        await this.#journal.remove(entry);
        ended.add(entry.slot);
      } else {
        slots.set(entry.slot, {entry});
      }
      return;
    }
    const [only] = context.unaccounted;
    if (only && context.lost === 1 && context.unaccounted.length === 1) {
      await this.#journal.write({...entry, orderId: only.id, status: 'placed'});
      slots.set(entry.slot, {entry, order: only});
    } else if (context.unaccounted.length === 0) {
      // Nothing on the instrument is unaccounted for: it never arrived or has already filled.
      await this.#journal.remove(entry);
      ended.add(entry.slot);
    } else {
      slots.set(entry.slot, {entry});
    }
  }

  /** Cash promised to an unpriced order on this instrument is released once the order is gone. */
  #releaseEndedUnpriced(instrument: string, open: readonly PendingOrder[]): void {
    const ids = new Set(open.map(order => order.id));
    for (const [id, promise] of this.#unpriced) {
      if (promise.instrument === instrument && !ids.has(id)) {
        promise.release();
        this.#unpriced.delete(id);
      }
    }
  }

  /**
   * Cancels a slot no longer wanted. A placement still unaccounted for keeps its entry, so the order is
   * cancelled once it turns up instead of living on with nothing following it.
   */
  async #withdraw(current: Slot, slot: string): Promise<RouteOutcome> {
    if (!current.order) {
      return waiting(slot, `The order in slot "${slot}" cannot be cancelled until it is found.`);
    }
    await this.#broker.cancelOrderById(current.order.pair, current.order.id);
    await this.#journal.remove(current.entry);
    return {slot, status: 'cancelled'};
  }

  async #settle(
    strategyId: string,
    pair: TradingPair,
    snapshot: AccountSnapshot,
    desired: DesiredOrder,
    current: Slot | undefined
  ): Promise<RouteOutcome> {
    const {executor, rules} = await this.#executorFor(pair);
    if (current?.order && sameOrder(desired.advice, current.order, {ownedBase: ownedBase(snapshot, pair), rules})) {
      return {order: current.order, slot: desired.slot, status: 'kept'};
    }
    if (current?.order) {
      await this.#broker.cancelOrderById(pair, current.order.id);
      await this.#journal.remove(current.entry);
      if (await this.#filledMeanwhile(pair, current.entry)) {
        return waiting(desired.slot, `The order in slot "${desired.slot}" filled before it could be replaced.`);
      }
    }
    // A placement still unaccounted for is resent under the id it was first sent with, accepted only once.
    const resend = current && !current.order ? current.entry.clientOrderId : undefined;
    const entry: JournalEntry = {
      clientOrderId: resend ?? `${strategyId}.${desired.slot}.${randomUUID().slice(0, 13)}`,
      instrument: pair.asString('/'),
      slot: desired.slot,
      status: 'placing',
      strategyId,
    };
    await this.#journal.write(entry);
    return this.#place(pair, executor, entry, desired);
  }

  /**
   * Whether a cancelled order filled, wholly or in part, before the cancel reached the broker: a venue
   * may answer a cancel for an order it has just filled without saying so. Only a broker that keeps
   * client order ids can be asked.
   */
  async #filledMeanwhile(pair: TradingPair, entry: JournalEntry): Promise<boolean> {
    if (!this.#broker.supportsClientOrderIds) {
      return false;
    }
    const state = await this.#broker.findOrderByClientId(pair, entry.clientOrderId);
    return state !== undefined && new Big(state.filledSize).gt(0);
  }

  async #place(
    pair: TradingPair,
    executor: AdviceExecutor,
    entry: JournalEntry,
    desired: DesiredOrder
  ): Promise<RouteOutcome> {
    const {advice} = desired;
    let needed = new Big(0);
    const {release, spendable} = await this.#ledger.takeSpendable(pair, available => {
      needed = executor.counterNeeded(advice, available);
      return needed;
    });
    const buying = advice.side === OrderSide.BUY;
    if (buying && (needed.gt(spendable.counter) || spendable.counter.eq(0))) {
      release();
      await this.#journal.remove(entry);
      return waiting(
        desired.slot,
        `Slot "${desired.slot}" needs ${needed.toFixed()} ${pair.counter} that is not free.`
      );
    }

    const naming = this.#broker.supportsClientOrderIds ? {clientOrderId: entry.clientOrderId} : {};
    const outcome = await executor.execute(advice, spendable, naming);

    if (outcome.status === 'PLACED') {
      const {order} = outcome;
      // Settled before the journal is written, so a failed write cannot strand the promised cash.
      if (order.type === OrderType.MARKET && order.side === OrderSide.BUY && !order.sizeInCounter) {
        // A market buy for a quantity names no price, so the broker cannot hold its cash yet.
        this.#unpriced.set(order.id, {instrument: entry.instrument, release});
      } else {
        release();
      }
      await this.#journal.write({...entry, orderId: order.id, status: 'placed'});
      return {order, slot: desired.slot, status: 'placed'};
    }

    release();
    // An answer that never came may still mean the order arrived, so the entry stays to be found again.
    if (!mayHaveLanded(outcome.error)) {
      await this.#journal.remove(entry);
    }
    return {reason: outcome.error, slot: desired.slot, status: canWaitFor(outcome.error) ? 'waiting' : 'refused'};
  }

  /** One executor per instrument, since its trading rules and fees cost two requests to learn. */
  #executorFor(pair: TradingPair): Promise<{executor: AdviceExecutor; rules: TradingRules}> {
    const instrument = pair.asString('/');
    let known = this.#executors.get(instrument);
    if (!known) {
      known = Promise.all([this.#broker.getTradingRules(pair), this.#broker.getFeeRates(pair)]).then(
        ([rules, feeRates]) => ({
          executor: new AdviceExecutor({broker: this.#broker, feeRates, pair, tradingRules: rules}),
          rules,
        })
      );
      // A failed lookup is forgotten, so the next route asks again.
      known.catch(() => this.#executors.delete(instrument));
      this.#executors.set(instrument, known);
    }
    return known;
  }
}
