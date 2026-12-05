import {describe, expect, it, vi} from 'vitest';
import {TradingPair} from '@typedtrader/exchange';
import type {logger} from '../logger.js';
import {db} from '../database/initializeDatabase.js';
import {accounts, instrumentOwners, orderJournal, strategies, watches} from '../database/schema.js';
import {renameSymbolPairs} from './renameSymbolPairs.js';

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

function brokerOf() {
  return {
    disconnect: vi.fn(),
    toSymbolPair: vi.fn(async (pair: TradingPair) => new TradingPair(SYMBOLS[pair.base] ?? pair.base, pair.counter)),
  };
}

function account(name: string) {
  return db
    .insert(accounts)
    .values({apiKey: 'k', apiSecret: 's', exchange: 'Trading212', name, userId: 'u'})
    .returning()
    .get().id;
}

describe('renameSymbolPairs', {concurrent: false}, () => {
  it("renames a strategy's pair with the instrument it owns and the orders journaled there", async () => {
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
    db.insert(orderJournal)
      .values({
        accountId: id,
        clientOrderId: 'c',
        instrument: 'FB_US_EQ/USD',
        slot: 'stop',
        status: 'placed',
        strategyId: `${strategy.id}`,
        writtenAt: 1,
      })
      .run();

    await renameSymbolPairs({brokerOf, db});

    const [row] = db
      .select()
      .from(strategies)
      .all()
      .filter(entry => entry.accountId === id);
    expect(row?.pair).toBe('META,USD');
    expect(
      db
        .select()
        .from(watches)
        .all()
        .find(entry => entry.accountId === id)?.pair
    ).toBe('META,USD');
    expect(
      db
        .select()
        .from(instrumentOwners)
        .all()
        .find(entry => entry.accountId === id)?.instrument
    ).toBe('META/USD');
    expect(
      db
        .select()
        .from(orderJournal)
        .all()
        .find(entry => entry.accountId === id)?.instrument
    ).toBe('META/USD');
  });

  it('asks no broker for an account whose pairs are already symbols', async () => {
    const id = account('plain');
    db.insert(strategies).values({accountId: id, config: '{}', pair: 'AAPL,USD', strategyName: 'x'}).run();
    const asked = vi.fn(brokerOf);

    await renameSymbolPairs({brokerOf: asked, db});

    expect(asked, 'a pair without an underscore is no broker name').not.toHaveBeenCalledWith(
      expect.objectContaining({id})
    );
  });

  it('keeps the pairs of an account whose broker cannot be asked, and renames the others', async () => {
    const failing = account('failing');
    const working = account('working');
    for (const accountId of [failing, working]) {
      db.insert(strategies).values({accountId, config: '{}', pair: 'AAPL_US_EQ,USD', strategyName: 'x'}).run();
    }

    await renameSymbolPairs({
      brokerOf: target => {
        if (target.id === failing) {
          throw new Error('Trading212 did not answer');
        }
        return brokerOf();
      },
      db,
    });

    const pairOf = (accountId: number) =>
      db
        .select()
        .from(strategies)
        .all()
        .find(entry => entry.accountId === accountId)?.pair;
    expect(pairOf(failing), 'renamed on the next start instead').toBe('AAPL_US_EQ,USD');
    expect(pairOf(working)).toBe('AAPL,USD');
  });
});
