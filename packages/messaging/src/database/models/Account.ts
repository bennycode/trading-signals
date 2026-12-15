import {eq, and, asc, sql} from 'drizzle-orm';
import {db} from '../initializeDatabase.js';
import type {Account as AccountType, NewAccount} from '../schema.js';
import {accounts} from '../schema.js';

export type AccountAttributes = AccountType;
export type AccountCreationAttributes = Omit<NewAccount, 'id' | 'createdAt' | 'updatedAt'>;

export class Account {
  static create(data: AccountCreationAttributes): AccountType {
    return db.insert(accounts).values(data).returning().get();
  }

  static findByPk(id: number): AccountType | undefined {
    return db.select().from(accounts).where(eq(accounts.id, id)).get();
  }

  static findByUserId(userId: string): AccountType[] {
    return db.select().from(accounts).where(eq(accounts.userId, userId)).orderBy(asc(accounts.id)).all();
  }

  /** Find the accounts using a feed without loading their credentials. */
  static findMarketDataConsumerIds(userId: string, sourceId: number): number[] {
    return db
      .select({id: accounts.id})
      .from(accounts)
      .where(and(eq(accounts.userId, userId), eq(accounts.marketDataAccountId, sourceId)))
      .all()
      .map(row => row.id);
  }

  static findByUserIdAndId(userId: string, id: number): AccountType | undefined {
    return db
      .select()
      .from(accounts)
      .where(and(eq(accounts.userId, userId), eq(accounts.id, id)))
      .get();
  }

  static findAllOrderedById(): AccountType[] {
    return db.select().from(accounts).orderBy(asc(accounts.id)).all();
  }

  static update(id: number, data: Partial<AccountCreationAttributes>): AccountType | undefined {
    return db
      .update(accounts)
      .set({...data, updatedAt: sql`CURRENT_TIMESTAMP`})
      .where(eq(accounts.id, id))
      .returning()
      .get();
  }

  static destroy(id: number): void {
    db.delete(accounts).where(eq(accounts.id, id)).run();
  }
}
