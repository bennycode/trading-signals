import {and, eq} from 'drizzle-orm';
import type {NodeSQLiteDatabase} from 'drizzle-orm/node-sqlite';
import type {JournalEntry, OrderJournal} from 'trading-strategies';
import {orderJournal} from '../schema.js';

export type Db = NodeSQLiteDatabase;

/** The order journal of one account, kept in the database so a crash mid-placement is found again. */
export class SqliteOrderJournal implements OrderJournal {
  readonly #db: Db;
  readonly #accountId: number;

  constructor(db: Db, accountId: number) {
    this.#db = db;
    this.#accountId = accountId;
  }

  async entries(instrument: string): Promise<readonly JournalEntry[]> {
    return this.#db
      .select()
      .from(orderJournal)
      .where(and(eq(orderJournal.accountId, this.#accountId), eq(orderJournal.instrument, instrument)))
      .all()
      .map(toEntry);
  }

  async all(): Promise<readonly JournalEntry[]> {
    return this.#db.select().from(orderJournal).where(eq(orderJournal.accountId, this.#accountId)).all().map(toEntry);
  }

  async write(entry: JournalEntry): Promise<void> {
    const row = {
      ...entry,
      accountId: this.#accountId,
      orderId: entry.orderId ?? null,
      reserved: entry.reserved ?? null,
    };
    this.#db
      .insert(orderJournal)
      .values(row)
      .onConflictDoUpdate({
        set: row,
        target: [orderJournal.accountId, orderJournal.instrument, orderJournal.strategyId, orderJournal.slot],
      })
      .run();
  }

  async remove(entry: Pick<JournalEntry, 'instrument' | 'slot' | 'strategyId'>): Promise<void> {
    this.#db
      .delete(orderJournal)
      .where(
        and(
          eq(orderJournal.accountId, this.#accountId),
          eq(orderJournal.instrument, entry.instrument),
          eq(orderJournal.strategyId, entry.strategyId),
          eq(orderJournal.slot, entry.slot)
        )
      )
      .run();
  }
}

function toEntry(row: typeof orderJournal.$inferSelect): JournalEntry {
  const {accountId: _, orderId, reserved, ...rest} = row;
  return {...rest, ...(orderId === null ? {} : {orderId}), ...(reserved === null ? {} : {reserved})};
}
