import {FORGOTTEN_AFTER_MS} from './fillGrace.js';

/**
 * Broker ids of placements whose answer was lost and that turned out to have finished, by the strategy
 * that placed them. Their journal entries are gone, but a fill of theirs may still be on its way.
 */
export class RecoveredOrders {
  readonly #orders = new Map<string, {at: number; strategyId: string}>();

  has(orderId: string, strategyId: string): boolean {
    return this.#orders.get(orderId)?.strategyId === strategyId;
  }

  remember(orderId: string, strategyId: string, now: number): void {
    for (const [id, {at}] of this.#orders) {
      if (now - at >= FORGOTTEN_AFTER_MS) {
        this.#orders.delete(id);
      }
    }
    this.#orders.set(orderId, {at: now, strategyId});
  }
}
