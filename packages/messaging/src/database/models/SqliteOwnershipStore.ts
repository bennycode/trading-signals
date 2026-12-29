import {and, eq} from 'drizzle-orm';
import type {OwnershipStore} from 'trading-strategies';
import {instrumentOwners} from '../schema.js';
import type {Db} from './AccountLedgerStores.js';

/** Which strategy owns which instrument on one account, kept in the database across restarts. */
export class SqliteOwnershipStore implements OwnershipStore {
  readonly #db: Db;
  readonly #accountId: number;

  constructor(db: Db, accountId: number) {
    this.#db = db;
    this.#accountId = accountId;
  }

  async owners(): Promise<ReadonlyMap<string, string>> {
    const rows = this.#db.select().from(instrumentOwners).where(eq(instrumentOwners.accountId, this.#accountId)).all();
    return new Map(rows.map(row => [row.instrument, row.strategyId]));
  }

  async setOwner(instrument: string, strategyId: string): Promise<void> {
    this.#db
      .insert(instrumentOwners)
      .values({accountId: this.#accountId, instrument, strategyId})
      .onConflictDoUpdate({set: {strategyId}, target: [instrumentOwners.accountId, instrumentOwners.instrument]})
      .run();
  }

  async removeOwner(instrument: string): Promise<void> {
    this.#db
      .delete(instrumentOwners)
      .where(and(eq(instrumentOwners.accountId, this.#accountId), eq(instrumentOwners.instrument, instrument)))
      .run();
  }
}
