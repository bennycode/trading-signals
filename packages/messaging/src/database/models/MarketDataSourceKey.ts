import {and, asc, eq} from 'drizzle-orm';
import {db} from '../initializeDatabase.js';
import {marketDataSources} from '../schema.js';
import type {MarketDataSourceRow, NewMarketDataSourceRow} from '../schema.js';

export class MarketDataSourceKey {
  /** A user has one key per provider, so saving another replaces it. */
  static save(data: Pick<NewMarketDataSourceRow, 'apiKey' | 'provider' | 'userId'>): MarketDataSourceRow {
    return db
      .insert(marketDataSources)
      .values(data)
      .onConflictDoUpdate({
        set: {apiKey: data.apiKey},
        target: [marketDataSources.userId, marketDataSources.provider],
      })
      .returning()
      .get();
  }

  static findByUserId(userId: string): MarketDataSourceRow[] {
    return db
      .select()
      .from(marketDataSources)
      .where(eq(marketDataSources.userId, userId))
      .orderBy(asc(marketDataSources.id))
      .all();
  }

  /** Returns what it removed, or nothing when the user has no such source. */
  static destroy(userId: string, id: number): MarketDataSourceRow | undefined {
    return db
      .delete(marketDataSources)
      .where(and(eq(marketDataSources.userId, userId), eq(marketDataSources.id, id)))
      .returning()
      .get();
  }
}
