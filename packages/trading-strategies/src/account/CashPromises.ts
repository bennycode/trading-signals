import Big from 'big.js';

/**
 * Cash promised to buys whose answer was lost, by the client order id each was sent under. The broker
 * may hold such an order without the router knowing, so its cash stays promised until the order is
 * found or known never to have arrived.
 */
export class CashPromises {
  readonly #byClientId = new Map<string, {amount: Big; release: () => void}>();

  has(clientOrderId: string): boolean {
    return this.#byClientId.has(clientOrderId);
  }

  /** What is promised under the id, or nothing. */
  amountOf(clientOrderId: string): Big {
    return this.#byClientId.get(clientOrderId)?.amount ?? new Big(0);
  }

  /** Keeps cash promised under the id, in place of whatever was promised under it before. */
  keep(clientOrderId: string, amount: Big, release: () => void): void {
    this.settle(clientOrderId);
    this.#byClientId.set(clientOrderId, {amount, release});
  }

  settle(clientOrderId: string): void {
    this.#byClientId.get(clientOrderId)?.release();
    this.#byClientId.delete(clientOrderId);
  }
}
