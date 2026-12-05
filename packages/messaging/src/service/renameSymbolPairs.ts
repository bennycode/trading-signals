import {and, eq} from 'drizzle-orm';
import type {BetterSQLite3Database} from 'drizzle-orm/better-sqlite3';
import {TradingPair, type Broker} from '@typedtrader/exchange';
import {db as appDb} from '../database/initializeDatabase.js';
import type {AccountAttributes} from '../database/models/Account.js';
import type * as schema from '../database/schema.js';
import {accounts, instrumentOwners, orderJournal, strategies, watches} from '../database/schema.js';
import {getAccountBrokerClient} from '../broker/getAccountBrokerClient.js';
import {logger} from '../logger.js';
import {ACCOUNT_WIDE} from '../command/strategy/strategyAdd.js';

type Db = BetterSQLite3Database<typeof schema>;
type SymbolBroker = Pick<Broker, 'disconnect' | 'toSymbolPair'>;

/**
 * Renames the pairs saved under a broker's own instrument names (Trading212's `FB_US_EQ,USD`) to the
 * symbols strategies use (`META,USD`), together with the instruments their strategies own and the
 * orders journaled there, so a renamed strategy still finds its position and its orders.
 *
 * Runs before any strategy starts, while no account has read its owners yet. An account whose broker
 * cannot be asked keeps its pairs until the strategy starts, which renames its own pair then.
 */
export async function renameSymbolPairs(
  options: {brokerOf?: (account: AccountAttributes) => SymbolBroker; db?: Db} = {}
): Promise<void> {
  const {brokerOf = getAccountBrokerClient, db = appDb} = options;
  for (const account of db.select().from(accounts).all()) {
    const saved = [
      ...db.select().from(strategies).where(eq(strategies.accountId, account.id)).all(),
      ...db.select().from(watches).where(eq(watches.accountId, account.id)).all(),
    ].filter(row => row.pair !== ACCOUNT_WIDE);
    // Only the broker's own names hold an underscore, so most accounts never ask their broker.
    if (!saved.some(row => row.pair.includes('_'))) {
      continue;
    }
    let broker: SymbolBroker | undefined;
    try {
      broker = brokerOf(account);
      for (const pair of new Set(saved.map(row => row.pair))) {
        const renamed = await broker.toSymbolPair(TradingPair.fromString(pair, ','));
        if (renamed.asString(',') !== pair) {
          renameSavedPair(db, account.id, TradingPair.fromString(pair, ','), renamed);
          logger.info({accountId: account.id, from: pair, to: renamed.asString(',')}, 'Renamed a saved pair');
        }
      }
    } catch (error) {
      logger.warn({accountId: account.id, err: error}, 'Saved pairs keep their names until the next start');
    } finally {
      broker?.disconnect();
    }
  }
}

/** Renames one pair everywhere the account keeps it, at once. */
export function renameSavedPair(db: Db, accountId: number, from: TradingPair, to: TradingPair): void {
  const [fromPair, toPair] = [from.asString(','), to.asString(',')];
  const [fromInstrument, toInstrument] = [from.asString('/'), to.asString('/')];
  db.transaction(tx => {
    tx.update(strategies)
      .set({pair: toPair})
      .where(and(eq(strategies.accountId, accountId), eq(strategies.pair, fromPair)))
      .run();
    tx.update(watches)
      .set({pair: toPair})
      .where(and(eq(watches.accountId, accountId), eq(watches.pair, fromPair)))
      .run();
    tx.update(instrumentOwners)
      .set({instrument: toInstrument})
      .where(and(eq(instrumentOwners.accountId, accountId), eq(instrumentOwners.instrument, fromInstrument)))
      .run();
    tx.update(orderJournal)
      .set({instrument: toInstrument})
      .where(and(eq(orderJournal.accountId, accountId), eq(orderJournal.instrument, fromInstrument)))
      .run();
  });
}
