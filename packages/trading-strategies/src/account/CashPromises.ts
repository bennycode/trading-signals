/**
 * Cash promised to buys the broker may not count yet, by the client order id each was sent under: a
 * market buy for a quantity, which names no price, and any buy whose answer was lost. A promise is
 * kept until the order fills, ends or is found to be counted by the broker.
 */
export class CashPromises {
  readonly #byClientId = new Map<string, {orderId?: string; release: () => void}>();
  /** Orders seen to fill, so a fill heard before its placement's answer still settles the promise. */
  readonly #filled = new Set<string>();
  /** ponytail: remembers the last 1000 fills, enough for any answer to catch up with its fill. */
  static readonly #REMEMBERED_FILLS = 1000;

  has(clientOrderId: string): boolean {
    return this.#byClientId.has(clientOrderId);
  }

  /** Keeps cash promised under the id, in place of whatever was promised under it before. */
  keep(clientOrderId: string, release: () => void, orderId?: string): void {
    this.settle(clientOrderId);
    if (orderId !== undefined && this.#filled.has(orderId)) {
      release();
      return;
    }
    this.#byClientId.set(clientOrderId, orderId === undefined ? {release} : {orderId, release});
  }

  /** Ties the promise to the order the broker created for it. */
  link(clientOrderId: string, orderId: string): void {
    const promise = this.#byClientId.get(clientOrderId);
    if (!promise) {
      return;
    }
    if (this.#filled.has(orderId)) {
      this.settle(clientOrderId);
      return;
    }
    promise.orderId = orderId;
  }

  settle(clientOrderId: string): void {
    this.#byClientId.get(clientOrderId)?.release();
    this.#byClientId.delete(clientOrderId);
  }

  filled(orderId: string): void {
    this.#filled.add(orderId);
    if (this.#filled.size > CashPromises.#REMEMBERED_FILLS) {
      const [oldest] = this.#filled;
      if (oldest !== undefined) {
        this.#filled.delete(oldest);
      }
    }
    for (const [clientOrderId, promise] of this.#byClientId) {
      if (promise.orderId === orderId) {
        this.settle(clientOrderId);
      }
    }
  }
}
