import assert from 'node:assert';
import Big from 'big.js';
import type {Candle, ClientOrderState, Fill, OrderOptions, PendingOrder} from './Broker.js';
import {matchMockOrder, type MockCosts} from './matchMockOrder.js';
import type {MockBalances} from './MockBalances.js';
import type {MockOrderTerms} from './mockOrderTerms.js';
import {toPendingMockOrder} from './toPendingMockOrder.js';
import type {TradingPair} from './TradingPair.js';

const isSameInstrument = (one: {base: string; counter: string}, other: {base: string; counter: string}) =>
  one.base === other.base && one.counter === other.counter;

/** The orders a {@link BrokerMock} was given, the money they hold and the fills they got. */
export class MockOrderBook {
  readonly #balances: MockBalances;
  /**
   * Exact amount put on hold per order, so cancels and fills release precisely what was
   * held — reconstructing the hold from order fields drifts once prices improve on fill.
   */
  readonly #orderHolds = new Map<string, {amount: Big; currency: string}>();
  readonly #fills: Fill[] = [];
  /** The order placed under every client order id, which a venue never accepts twice. */
  readonly #clientOrderIds = new Map<string, {id: string; pair: TradingPair}>();
  #nextOrderId = 1;
  #pending: PendingOrder[] = [];

  constructor(balances: MockBalances) {
    this.#balances = balances;
  }

  get pending(): readonly PendingOrder[] {
    return this.#pending;
  }

  openOrdersOf(pair: TradingPair): PendingOrder[] {
    return this.#pending.filter(order => isSameInstrument(order.pair, pair));
  }

  /** Newest first. */
  fillsOf(pair: TradingPair): Fill[] {
    return this.#fills.filter(fill => isSameInstrument(fill.pair, pair)).reverse();
  }

  fillOf(orderId: string): Fill | undefined {
    return this.#fills.find(fill => fill.order_id === orderId);
  }

  add(pair: TradingPair, options: OrderOptions, terms: MockOrderTerms): PendingOrder {
    const {clientOrderId} = options;
    // A venue refuses a second order under an id it has already seen, filled or not.
    assert.ok(
      clientOrderId === undefined || !this.#clientOrderIds.has(clientOrderId),
      `Client order id "${clientOrderId}" is taken`
    );
    const id = String(this.#nextOrderId++);
    this.#balances.hold(terms.hold.currency, terms.hold.amount);
    this.#orderHolds.set(id, terms.hold);
    // Taken only once the order exists: an order the venue refused never held the id.
    if (clientOrderId !== undefined) {
      this.#clientOrderIds.set(clientOrderId, {id, pair});
    }
    const pending = toPendingMockOrder(id, pair, options, terms);
    this.#pending.push(pending);
    return pending;
  }

  /** Fills what the candle reaches, on the candle's own instrument only. */
  match(candle: Candle, costs: MockCosts): Fill[] {
    const newFills: Fill[] = [];
    this.#pending = this.#pending.filter(order => {
      const fill = isSameInstrument(order.pair, candle) ? matchMockOrder(order, candle, costs) : null;
      if (fill) {
        this.#balances.settle(fill, this.#releaseHold(order.id).amount);
        this.#fills.push(fill);
        newFills.push(fill);
      }
      return !fill;
    });
    return newFills;
  }

  /** Gives back exactly what was held for this order, whatever its type. */
  cancel(orderId: string): void {
    const remaining = this.#pending.filter(order => order.id !== orderId);
    if (remaining.length === this.#pending.length) {
      throw new Error(`Order ${orderId} not found`);
    }
    this.#pending = remaining;
    const hold = this.#releaseHold(orderId);
    this.#balances.refund(hold.currency, hold.amount);
  }

  #releaseHold(orderId: string) {
    const hold = this.#orderHolds.get(orderId);
    assert.ok(hold, `No hold recorded for order "${orderId}"`);
    this.#orderHolds.delete(orderId);
    return hold;
  }

  findByClientId(pair: TradingPair, clientOrderId: string): ClientOrderState | undefined {
    const placed = this.#clientOrderIds.get(clientOrderId);
    if (placed === undefined) {
      return undefined;
    }
    assert.ok(
      placed.pair.asString('/') === pair.asString('/'),
      `Client order id "${clientOrderId}" belongs to an order for ${placed.pair.asString('/')}, not ${pair.asString('/')}.`
    );
    const orderId = placed.id;
    const filledSize = this.#fills
      .filter(fill => fill.order_id === orderId)
      .reduce((sum, fill) => sum.plus(fill.size), new Big(0))
      .toFixed();
    const open = this.#pending.find(order => order.id === orderId);
    return open ? {filledSize, kind: 'open', order: open} : {filledSize, kind: 'closed', orderId};
  }
}
