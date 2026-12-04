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
 * cash for it yet, the market was shut, or the slot's order ended since the strategy decided, which
 * makes the decision stale. `refused` will not succeed however often it is tried.
 */
export type RouteOutcome = {readonly slot: string} & (
  | {readonly order: PendingOrder; readonly status: 'kept' | 'placed'}
  | {readonly status: 'cancelled'}
  | {readonly reason: Error; readonly status: 'refused' | 'waiting'}
);

const WAITING = /insufficient|buying power|market is closed|market closed|not open|halted|outside .*hours/i;

/** Whether the request may have reached the broker even though it failed: a timeout or a server error. */
function mayHaveLanded(error: Error): boolean {
  const status = 'status' in error && typeof error.status === 'number' ? error.status : undefined;
  return status === 0 || (status !== undefined && status >= 500);
}

function canWaitFor(error: Error): boolean {
  return error instanceof OrderSizeBelowMinimumError || mayHaveLanded(error) || WAITING.test(error.message);
}

function ownedBase(snapshot: AccountSnapshot, pair: TradingPair): Big {
  const held = snapshot.balances.find(balance => balance.currency === pair.base);
  return held && held.position === OrderPosition.LONG ? new Big(held.available).plus(held.hold) : new Big(0);
}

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
 */
export class OrderRouter {
  readonly #broker: RouterBroker;
  readonly #journal: OrderJournal;
  readonly #ledger: AccountLedger;
  readonly #executors = new Map<string, Promise<{executor: AdviceExecutor; rules: TradingRules}>>();
  /** Cash promised to orders the broker cannot price yet, kept until each fills or leaves the book. */
  readonly #unpriced = new Map<string, () => void>();

  constructor(options: {broker: RouterBroker; journal: OrderJournal; ledger: AccountLedger}) {
    this.#broker = options.broker;
    this.#journal = options.journal;
    this.#ledger = options.ledger;
    this.#ledger.onFill(this.#onFill);
  }

  readonly #onFill = (fill: Fill): void => {
    this.#unpriced.get(fill.order_id)?.();
    this.#unpriced.delete(fill.order_id);
  };

  /** Makes the strategy's orders on the instrument the ones it asks for, slot by slot. */
  route(strategyId: string, pair: TradingPair, desired: readonly DesiredOrder[]): Promise<RouteOutcome[]> {
    return this.#ledger.withInstrument(pair, async turn => {
      await turn.claim(strategyId);
      const snapshot = await turn.read();
      const {ended, slots} = await this.#currentSlots(strategyId, pair, snapshot);
      const outcomes: RouteOutcome[] = [];
      const wanted = new Set(desired.map(order => order.slot));

      for (const [slot, current] of slots) {
        if (!wanted.has(slot)) {
          outcomes.push(await this.#cancel(current, slot));
        }
      }
      for (const order of desired) {
        if (ended.has(order.slot)) {
          outcomes.push({
            reason: new Error(`The order in slot "${order.slot}" ended since the strategy decided.`),
            slot: order.slot,
            status: 'waiting',
          });
          continue;
        }
        outcomes.push(await this.#settle(strategyId, pair, snapshot, order, slots.get(order.slot)));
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
    const entries = (await this.#journal.entries(instrument)).filter(entry => entry.strategyId === strategyId);
    const linked = new Set(entries.map(entry => entry.orderId));
    const slots = new Map<string, Slot>();
    const ended = new Set<string>();

    for (const order of this.#unpricedNoLongerOpen(open)) {
      this.#unpriced.get(order)?.();
      this.#unpriced.delete(order);
    }

    for (const entry of entries) {
      const working = open.find(
        order =>
          order.id === entry.orderId ||
          (order.clientOrderId !== undefined && order.clientOrderId === entry.clientOrderId)
      );
      if (working) {
        slots.set(entry.slot, {entry, order: working});
        continue;
      }
      if (entry.status === 'placed') {
        await this.#journal.remove(entry);
        ended.add(entry.slot);
        continue;
      }
      const found = await this.#findLost(pair, entry, open, linked);
      if (found === 'resend') {
        slots.set(entry.slot, {entry});
      } else if (found) {
        await this.#journal.write({...entry, orderId: found.id, status: 'placed'});
        slots.set(entry.slot, {entry, order: found});
      } else {
        await this.#journal.remove(entry);
        ended.add(entry.slot);
      }
    }
    return {ended, slots};
  }

  #unpricedNoLongerOpen(open: readonly PendingOrder[]): string[] {
    const ids = new Set(open.map(order => order.id));
    return [...this.#unpriced.keys()].filter(id => !ids.has(id));
  }

  /**
   * Where an order went whose placement never got an answer. With client order ids the broker is asked
   * by the id: still working, finished, or never received, which makes sending it again under the same
   * id safe. Without them, an order on the instrument that no slot accounts for is the one, since the
   * instrument has a single owner; none means it either never arrived or already finished, which
   * cannot be told apart, so nothing is resent until the strategy has decided again.
   */
  async #findLost(
    pair: TradingPair,
    entry: JournalEntry,
    open: readonly PendingOrder[],
    linked: ReadonlySet<string | undefined>
  ): Promise<PendingOrder | 'resend' | undefined> {
    if (this.#broker.supportsClientOrderIds) {
      const state = await this.#broker.findOrderByClientId(pair, entry.clientOrderId);
      if (state === undefined) {
        return 'resend';
      }
      return state.kind === 'open' ? state.order : undefined;
    }
    return open.find(order => !linked.has(order.id));
  }

  async #cancel(current: Slot, slot: string): Promise<RouteOutcome> {
    if (current.order) {
      await this.#broker.cancelOrderById(current.order.pair, current.order.id);
    }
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
    }
    // A lost placement is resent under the id it was first sent with, which the broker accepts only once.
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

  async #place(
    pair: TradingPair,
    executor: AdviceExecutor,
    entry: JournalEntry,
    desired: DesiredOrder
  ): Promise<RouteOutcome> {
    const {release, spendable} = await this.#ledger.takeSpendable(pair, available =>
      executor.counterNeeded(desired.advice, available)
    );
    const naming = this.#broker.supportsClientOrderIds ? {clientOrderId: entry.clientOrderId} : {};
    const outcome = await executor.execute(desired.advice, spendable, naming);

    if (outcome.status === 'PLACED') {
      await this.#journal.write({...entry, orderId: outcome.order.id, status: 'placed'});
      // A market buy for a quantity names no price, so the broker cannot hold its cash yet.
      const {order} = outcome;
      if (order.type === OrderType.MARKET && order.side === OrderSide.BUY && !order.sizeInCounter) {
        this.#unpriced.set(outcome.order.id, release);
      } else {
        release();
      }
      return {order: outcome.order, slot: desired.slot, status: 'placed'};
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
