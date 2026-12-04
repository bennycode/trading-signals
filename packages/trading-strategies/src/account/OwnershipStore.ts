/**
 * Which strategy owns which instrument on one account, kept across restarts.
 *
 * An instrument has exactly one owner per account, so a strategy's position in it is the broker's
 * position, read as it is: nothing is split between strategies, and two strategies can never cancel
 * or resize each other's orders in it.
 */
export type OwnershipStore = {
  /** Every owned instrument, keyed by `pair.asString('/')`, with the id of the strategy owning it. */
  owners(): Promise<ReadonlyMap<string, string>>;
  setOwner(instrument: string, strategyId: string): Promise<void>;
  removeOwner(instrument: string): Promise<void>;
};

/** Ownership that lives as long as the process, for backtests and tests. */
export class InMemoryOwnershipStore implements OwnershipStore {
  readonly #owners = new Map<string, string>();

  async owners(): Promise<ReadonlyMap<string, string>> {
    return new Map(this.#owners);
  }

  async setOwner(instrument: string, strategyId: string): Promise<void> {
    this.#owners.set(instrument, strategyId);
  }

  async removeOwner(instrument: string): Promise<void> {
    this.#owners.delete(instrument);
  }
}
