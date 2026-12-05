import {describe, expect, it, vi} from 'vitest';
import {TradingPair} from '@typedtrader/exchange';
import type {logger} from '../logger.js';
import {db} from '../database/initializeDatabase.js';
import {accounts, instrumentOwners, orderJournal, strategies, watches} from '../database/schema.js';
import {renameAccountPairs, startingPair} from './renameSymbolPairs.js';

vi.mock(import('../logger.js'), () => ({
  logger: {debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn()} as unknown as typeof logger,
}));

vi.mock(import('../database/initializeDatabase.js'), async () => {
  const {default: Database} = await import('better-sqlite3-multiple-ciphers');
  const {drizzle} = await import('drizzle-orm/better-sqlite3');
  const {migrate} = await import('drizzle-orm/better-sqlite3/migrator');
  const {join} = await import('node:path');
  const schema = await import('../database/schema.js');
  const db = drizzle(new Database(':memory:'), {schema});
  migrate(db, {migrationsFolder: join(import.meta.dirname, '../../migrations')});
  return {db, initializeDatabase: vi.fn()};
});

/** Trading212's names for what the market calls META and AAPL. */
const SYMBOLS: Record<string, string> = {AAPL_US_EQ: 'AAPL', FB_US_EQ: 'META'};

const broker = {
  toSymbolPair: vi.fn(async (pair: TradingPair) => new TradingPair(SYMBOLS[pair.base] ?? pair.base, pair.counter)),
};

function account(name: string) {
  return db
    .insert(accounts)
    .values({apiKey: 'k', apiSecret: 's', exchange: 'Trading212', name, userId: 'u'})
    .returning()
    .get().id;
}

function journal(accountId: number, instrument: string, strategyId: string) {
  db.insert(orderJournal)
    .values({accountId, clientOrderId: 'c', instrument, slot: 'stop', status: 'placed', strategyId, writtenAt: 1})
    .run();
}

describe('renameAccountPairs', {concurrent: false}, () => {
  it("renames a strategy's pair with its watches, the instrument it owns and the orders journaled there", async () => {
    const id = account('renamed');
    const strategy = db
      .insert(strategies)
      .values({accountId: id, config: '{}', pair: 'FB_US_EQ,USD', strategyName: 'x'})
      .returning()
      .get();
    db.insert(watches)
      .values({
        accountId: id,
        alertPrice: '1',
        baselinePrice: '1',
        intervalMs: 1,
        pair: 'FB_US_EQ,USD',
        thresholdDirection: 'up',
        thresholdType: 'percent',
        thresholdValue: '1',
      })
      .run();
    db.insert(instrumentOwners)
      .values({accountId: id, instrument: 'FB_US_EQ/USD', strategyId: `${strategy.id}`})
      .run();
    journal(id, 'FB_US_EQ/USD', `${strategy.id}`);

    await renameAccountPairs(db, id, broker);

    const of = <T extends {accountId: number}>(rows: T[]) => rows.find(row => row.accountId === id);
    expect(of(db.select().from(strategies).all())?.pair).toBe('META,USD');
    expect(of(db.select().from(watches).all())?.pair).toBe('META,USD');
    expect(of(db.select().from(instrumentOwners).all())?.instrument).toBe('META/USD');
    expect(of(db.select().from(orderJournal).all())?.instrument).toBe('META/USD');
  });

  it('renames what a removed strategy still owns, so a new one cannot claim it under the new name', async () => {
    const id = account('removed');
    db.insert(instrumentOwners).values({accountId: id, instrument: 'AAPL_US_EQ/USD', strategyId: '99'}).run();

    await renameAccountPairs(db, id, broker);

    const owners = db.select().from(instrumentOwners).all();
    expect(owners.find(row => row.accountId === id)?.instrument).toBe('AAPL/USD');
  });

  it('asks no broker for an account whose pairs are already symbols', async () => {
    const id = account('plain');
    db.insert(strategies).values({accountId: id, config: '{}', pair: 'AAPL,USD', strategyName: 'x'}).run();
    const other = account('legacy');
    db.insert(strategies).values({accountId: other, config: '{}', pair: 'FB_US_EQ,USD', strategyName: 'x'}).run();
    const asking = {toSymbolPair: vi.fn(broker.toSymbolPair)};

    await renameAccountPairs(db, id, asking);

    expect(asking.toSymbolPair, 'a pair without an underscore is no broker name').not.toHaveBeenCalled();
  });

  it('leaves other accounts alone', async () => {
    const renaming = account('renaming');
    const other = account('other');
    for (const accountId of [renaming, other]) {
      db.insert(strategies).values({accountId, config: '{}', pair: 'AAPL_US_EQ,USD', strategyName: 'x'}).run();
    }

    await renameAccountPairs(db, renaming, broker);

    const pairOf = (accountId: number) =>
      db
        .select()
        .from(strategies)
        .all()
        .find(row => row.accountId === accountId)?.pair;
    expect(pairOf(renaming)).toBe('AAPL,USD');
    expect(pairOf(other), 'renamed when its own first strategy starts').toBe('AAPL_US_EQ,USD');
  });

  it('renames a pair a strategy was saved under since, as it starts', async () => {
    const id = account('added later');
    db.insert(strategies).values({accountId: id, config: '{}', pair: 'FB_US_EQ,USD', strategyName: 'x'}).run();

    const pair = await startingPair(db, id, 'FB_US_EQ,USD', broker);

    expect(pair.asString(',')).toBe('META,USD');
    expect(
      db
        .select()
        .from(strategies)
        .all()
        .find(row => row.accountId === id)?.pair
    ).toBe('META,USD');
  });
});
