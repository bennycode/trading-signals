import Big from 'big.js';
import {AmbiguousOrderError, OrderPosition, OrderSide, OrderType} from '@typedtrader/exchange';
import type {Broker, PendingOrder, TradingPair, TradingRules} from '@typedtrader/exchange';
import {AdviceExecutor, type AdviceExecutorBroker} from '../trader/AdviceExecutor.js';
import {OrderSizeBelowMinimumError} from '../trader/OrderSizeBelowMinimumError.js';
import {AllAvailableAmount, type OrderAdvice} from '../trader/TradingSessionTypes.js';
import type {AccountSnapshot} from './AccountLedger.js';
import type {JournalEntry} from './OrderJournal.js';

/** How long a placement nobody can find holds its instrument before it is taken never to have arrived. */
export const UNANSWERED_FOR_MS = 5 * 60_000;

/** Messages of refusals that more cash or an open market can turn into a fill, lower-cased. */
const WAITING_FOR = [
  'insufficient',
  'buying power',
  'market is closed',
  'market closed',
  'not open',
  'halted',
  'outside',
];

/** A venue refusing an id it has already seen, which means the order sent under it exists. */
function refusesUsedId(message: string): boolean {
  const text = message.toLowerCase();
  const namesTheId = text.includes('client_order_id') || text.includes('client order id');
  return namesTheId && ['unique', 'taken', 'exists', 'duplicate'].some(word => text.includes(word));
}

/** A market buy of a quantity with no expected price above zero, whose cost nothing can hold back. */
export function namesNoPrice(advice: OrderAdvice): boolean {
  return (
    advice.side === OrderSide.BUY &&
    advice.type === OrderType.MARKET &&
    advice.amountIn === 'base' &&
    !new Big(advice.expectedPrice ?? 0).gt(0)
  );
}

/** Keep uncertain placements in the journal until the broker can account for them. */
export function mayHaveLanded(error: Error): boolean {
  const status = 'status' in error && typeof error.status === 'number' ? error.status : undefined;
  return (
    status === 0 ||
    (status !== undefined && status >= 500) ||
    error instanceof AmbiguousOrderError ||
    // The venue answered and the answer could not be read, so the order may well exist.
    error.name === 'ZodError' ||
    refusesUsedId(error.message)
  );
}

export function canWaitFor(error: Error, advice: OrderAdvice): boolean {
  // A fixed quantity to buy stays below the minimum however much cash there is; one spending all of it does not.
  if (error instanceof OrderSizeBelowMinimumError) {
    return !(advice.side === OrderSide.BUY && advice.amountIn === 'base' && advice.amount !== AllAvailableAmount);
  }
  // A rate limit refused this attempt. A later strategy decision can try again.
  if ('status' in error && error.status === 429) {
    return true;
  }
  return mayHaveLanded(error) || WAITING_FOR.some(words => error.message.toLowerCase().includes(words));
}

export function ownedBase(snapshot: AccountSnapshot, pair: TradingPair): Big {
  const held = snapshot.balances.find(balance => balance.currency === pair.base);
  return held && held.position === OrderPosition.LONG ? new Big(held.available).plus(held.hold) : new Big(0);
}

/** Whether an instrument no strategy owns has orders or a position, which are then someone's by hand. */
export function tradedByHand(snapshot: AccountSnapshot, pair: TradingPair): boolean {
  const held = snapshot.balances.find(balance => balance.currency === pair.base);
  const open = snapshot.openOrders.get(pair.asString('/')) ?? [];
  return open.length > 0 || new Big(held?.available ?? 0).plus(held?.hold ?? 0).gt(0);
}

/** An order the strategy's own reading already showed gone was decided on knowingly, so its end is no news. */
export function dropKnownEnds(ended: Map<string, string | undefined>, seen: readonly PendingOrder[] | undefined): void {
  for (const [slot, orderId] of ended) {
    if (seen !== undefined && orderId !== undefined && !seen.some(order => order.id === orderId)) {
      ended.delete(slot);
    }
  }
}

/**
 * The stop someone rested by hand under a holding, when it is all that works on the instrument. A sell
 * stop with nothing held opens a short instead, and beside another order it is not alone to replace.
 */
export function handPlacedStop(snapshot: AccountSnapshot, pair: TradingPair): PendingOrder | undefined {
  const [order, ...others] = snapshot.openOrders.get(pair.asString('/')) ?? [];
  const guards = order?.type === OrderType.STOP && order.side === OrderSide.SELL && ownedBase(snapshot, pair).gt(0);
  return guards && others.length === 0 ? order : undefined;
}

export function workingOrder(entry: JournalEntry, open: readonly PendingOrder[]): PendingOrder | undefined {
  return open.find(
    order =>
      order.id === entry.orderId || (order.clientOrderId !== undefined && order.clientOrderId === entry.clientOrderId)
  );
}

/** One executor per instrument, kept, since its trading rules and fees cost two requests to learn. */
export class ExecutorCache {
  readonly #broker: AdviceExecutorBroker & Pick<Broker, 'getFeeRates' | 'getTradingRules'>;
  readonly #known = new Map<string, Promise<{executor: AdviceExecutor; rules: TradingRules}>>();

  constructor(broker: AdviceExecutorBroker & Pick<Broker, 'getFeeRates' | 'getTradingRules'>) {
    this.#broker = broker;
  }

  for(pair: TradingPair): Promise<{executor: AdviceExecutor; rules: TradingRules}> {
    const instrument = pair.asString('/');
    let known = this.#known.get(instrument);
    if (!known) {
      known = Promise.all([this.#broker.getTradingRules(pair), this.#broker.getFeeRates(pair)]).then(
        ([rules, feeRates]) => ({
          executor: new AdviceExecutor({broker: this.#broker, feeRates, pair, tradingRules: rules}),
          rules,
        })
      );
      // A failed lookup is forgotten, so the next route asks again.
      known.catch(() => this.#known.delete(instrument));
      this.#known.set(instrument, known);
    }
    return known;
  }
}
