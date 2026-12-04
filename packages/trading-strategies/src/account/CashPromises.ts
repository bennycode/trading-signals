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

  /** Promises more cash under the id, on top of whatever is promised under it already. */
  add(clientOrderId: string, amount: Big, release: () => void): void {
    const prior = this.#byClientId.get(clientOrderId);
    this.#byClientId.set(
      clientOrderId,
      prior
        ? {
            amount: prior.amount.plus(amount),
            release: () => {
              prior.release();
              release();
            },
          }
        : {amount, release}
    );
  }

  settle(clientOrderId: string): void {
    this.#byClientId.get(clientOrderId)?.release();
    this.#byClientId.delete(clientOrderId);
  }
}
