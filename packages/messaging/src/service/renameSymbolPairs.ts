import {and, eq} from 'drizzle-orm';
import type {BetterSQLite3Database} from 'drizzle-orm/better-sqlite3';
import {TradingPair, type Broker} from '@typedtrader/exchange';
import type * as schema from '../database/schema.js';
import {instrumentOwners, orderJournal, strategies, watches} from '../database/schema.js';
import {logger} from '../logger.js';

type Db = BetterSQLite3Database<typeof schema>;

/**
 * Renames every pair one account saved under its broker's own instrument names (Trading212's
 * `FB_US_EQ`) to the names its positions are reported by (`META`): in its strategies and watches,
 * and in the instruments it owns and the orders it journaled, which outlive a removed strategy while
 * an order of it is unresolved. Run before the account reads its owners, so no strategy can claim an
 * instrument under its new name while an old owner still holds it under the old one. Once renamed,
 * nothing is left to rename, so running it on every start asks the broker only the first time.
 */
export async function renameAccountPairs(
  db: Db,
  accountId: number,
  broker: Pick<Broker, 'toSymbolPair'>
): Promise<void> {
  const saved = [
    ...db.select({pair: strategies.pair}).from(strategies).where(eq(strategies.accountId, accountId)).all(),
    ...db.select({pair: watches.pair}).from(watches).where(eq(watches.accountId, accountId)).all(),
  ].map(({pair}) => pair.split(','));
  const kept = [
    ...db
      .select({instrument: instrumentOwners.instrument})
      .from(instrumentOwners)
      .where(eq(instrumentOwners.accountId, accountId))
      .all(),
    ...db
      .select({instrument: orderJournal.instrument})
      .from(orderJournal)
      .where(eq(orderJournal.accountId, accountId))
      .all(),
  ].map(({instrument}) => instrument.split('/'));
  const pairs = new Map(
    [...saved, ...kept].flatMap(([base, counter]) =>
      // Only a broker's own names hold an underscore, so an account without one never asks its broker.
      base && counter && base.includes('_') ? [[`${base}/${counter}`, new TradingPair(base, counter)] as const] : []
    )
  );
  for (const pair of pairs.values()) {
    const renamed = await broker.toSymbolPair(pair);
    if (renamed.base !== pair.base || renamed.counter !== pair.counter) {
      renameSavedPair(db, accountId, pair, renamed);
      logger.info({accountId, from: pair.asString('/'), to: renamed.asString('/')}, 'Renamed a saved pair');
    }
  }
}

/** Renames one pair everywhere the account keeps it, at once. */
function renameSavedPair(db: Db, accountId: number, from: TradingPair, to: TradingPair): void {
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

/** The pair a strategy starts on, renamed first if it was saved under the broker's own name. */
export async function startingPair(
  db: Db,
  accountId: number,
  saved: string,
  broker: Pick<Broker, 'toSymbolPair'>
): Promise<TradingPair> {
  const pair = TradingPair.fromString(saved, ',');
  const renamed = await broker.toSymbolPair(pair);
  if (renamed.base !== pair.base || renamed.counter !== pair.counter) {
    renameSavedPair(db, accountId, pair, renamed);
  }
  return renamed;
}
