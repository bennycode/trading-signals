import {drizzle} from 'drizzle-orm/node-sqlite';
import {migrate} from 'drizzle-orm/node-sqlite/migrator';
import {DatabaseSync} from 'node:sqlite';
import path from 'node:path';
import {describe, expect, it} from 'vitest';
import type {JournalEntry} from 'trading-strategies';
import * as schema from '../schema.js';
import {SqliteOrderJournal} from './AccountLedgerStores.js';
import {SqliteOwnershipStore} from './SqliteOwnershipStore.js';

/** A fresh database with every migration applied, and two accounts to tell apart. */
function createDatabase() {
  // The accounts table encrypts its credentials, so storing one needs the key the bot runs with.
  process.env.TYPEDTRADER_DB_ENCRYPTION_KEY = 'a key only this test knows';
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON');
  const db = drizzle({client: sqlite});
  migrate(db, {migrationsFolder: path.join(import.meta.dirname, '../../../migrations')});
  const account = (name: string) =>
    db
      .insert(schema.accounts)
      .values({apiKey: 'k', apiSecret: 's', exchange: 'alpaca', name, userId: 'u'})
      .returning()
      .get().id;
  return {alpaca: account('alpaca'), db, sqlite, trading212: account('trading212')};
}

const entry: JournalEntry = {
  clientOrderId: 'c-1',
  instrument: 'AAPL/USD',
  slot: 'entry',
  status: 'placing',
  strategyId: '7',
  writtenAt: 1,
};

describe('SqliteOwnershipStore', () => {
  it('keeps each account its own owners', async () => {
    const {alpaca, db, trading212} = createDatabase();
    await new SqliteOwnershipStore(db, alpaca).setOwner('AAPL/USD', '7');
    await new SqliteOwnershipStore(db, trading212).setOwner('AAPL/USD', '9');

    expect([...(await new SqliteOwnershipStore(db, alpaca).owners())]).toEqual([['AAPL/USD', '7']]);
    expect([...(await new SqliteOwnershipStore(db, trading212).owners())]).toEqual([['AAPL/USD', '9']]);
  });

  it('gives an instrument up', async () => {
    const {alpaca, db} = createDatabase();
    const store = new SqliteOwnershipStore(db, alpaca);
    await store.setOwner('AAPL/USD', '7');

    await store.removeOwner('AAPL/USD');

    expect(await store.owners()).toEqual(new Map());
  });
});

describe('SqliteOrderJournal', () => {
  it('replaces the entry of a slot, keeping what the broker answered', async () => {
    const {alpaca, db} = createDatabase();
    const journal = new SqliteOrderJournal(db, alpaca);
    await journal.write({...entry, reserved: '100'});

    await journal.write({...entry, orderId: 'o-1', status: 'placed', writtenAt: 2});

    expect(
      await journal.entries('AAPL/USD'),
      'one entry per slot, without the cash promise it no longer holds'
    ).toEqual([{...entry, orderId: 'o-1', status: 'placed', writtenAt: 2}]);
  });

  it('survives a restart', async () => {
    const {alpaca, db} = createDatabase();
    await new SqliteOrderJournal(db, alpaca).write(entry);

    expect(await new SqliteOrderJournal(db, alpaca).all()).toEqual([entry]);
  });

  it('removes only the slot asked for', async () => {
    const {alpaca, db} = createDatabase();
    const journal = new SqliteOrderJournal(db, alpaca);
    await journal.write(entry);
    await journal.write({...entry, clientOrderId: 'c-2', slot: 'floor'});

    await journal.remove(entry);

    expect((await journal.all()).map(({slot}) => slot)).toEqual(['floor']);
  });

  it('is cleared with its account', async () => {
    const {alpaca, db, sqlite} = createDatabase();
    await new SqliteOrderJournal(db, alpaca).write(entry);

    sqlite.prepare('DELETE FROM accounts WHERE id = ?').run(alpaca);

    expect(await new SqliteOrderJournal(db, alpaca).all()).toEqual([]);
  });
});
