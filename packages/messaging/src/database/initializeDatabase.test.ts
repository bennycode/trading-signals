import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import path from 'node:path';
import {beforeEach, describe, expect, it, vi} from 'vitest';
import type {logger} from '../logger.js';

vi.mock(import('../logger.js'), () => ({
  logger: {debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn()} as unknown as typeof logger,
}));

/** Loads the module afresh, since it keeps the open database and the derived key in its own state. */
async function freshDatabase(directory: string, key: string) {
  vi.resetModules();
  process.env.TYPEDTRADER_DB_DIRECTORY = directory;
  process.env.TYPEDTRADER_DB_ENCRYPTION_KEY = key;
  const module = await import('./initializeDatabase.js');
  return module;
}

describe('initializeDatabase', {concurrent: false}, () => {
  let directory = '';

  beforeEach(() => {
    directory = mkdtempSync(path.join(tmpdir(), 'typedtrader-db-'));
  });

  it('needs to know where the database belongs', async () => {
    vi.resetModules();
    delete process.env.TYPEDTRADER_DB_DIRECTORY;
    process.env.TYPEDTRADER_DB_ENCRYPTION_KEY = 'a key';
    const {initializeDatabase} = await import('./initializeDatabase.js');
    await expect(initializeDatabase()).rejects.toThrow('TYPEDTRADER_DB_DIRECTORY');
  });

  it('needs a key, since it has credentials to encrypt', async () => {
    vi.resetModules();
    process.env.TYPEDTRADER_DB_DIRECTORY = directory;
    delete process.env.TYPEDTRADER_DB_ENCRYPTION_KEY;
    const {initializeDatabase} = await import('./initializeDatabase.js');
    await expect(initializeDatabase()).rejects.toThrow('TYPEDTRADER_DB_ENCRYPTION_KEY');
  });

  it('refuses to come up with a key the stored credentials were not written with', async () => {
    const first = await freshDatabase(directory, 'the key it was stored with');
    await first.initializeDatabase();
    const {accounts} = await import('./schema.js');
    first.db
      .insert(accounts)
      .values({apiKey: 'PKSECRETKEY123', apiSecret: 'SECRETVALUE456', exchange: 'Alpaca', name: 'live', userId: 'u'})
      .run();

    const second = await freshDatabase(directory, 'a key somebody else set');
    await expect(
      second.initializeDatabase(),
      'coming up without working credentials would leave every strategy unable to trade'
    ).rejects.toThrow('cannot be read with this TYPEDTRADER_DB_ENCRYPTION_KEY');
  });

  it('refuses to come up when a later account cannot be read, not only the first', async () => {
    const first = await freshDatabase(directory, 'the key it was stored with');
    await first.initializeDatabase();
    const {accounts} = await import('./schema.js');
    first.db
      .insert(accounts)
      .values({apiKey: 'PKSECRETKEY123', apiSecret: 'SECRETVALUE456', exchange: 'Alpaca', name: 'live', userId: 'u'})
      .run();
    // Written around the encrypted column, as a hand-edited or half-restored row would be.
    const beside = new DatabaseSync(path.join(directory, 'typedtrader.db'));
    beside.exec(
      "insert into accounts (apiKey, apiSecret, exchange, name, userId) values ('plain', 'plain', 'Alpaca', 'second', 'u')"
    );
    beside.close();

    const second = await freshDatabase(directory, 'the key it was stored with');
    await expect(second.initializeDatabase()).rejects.toThrow('cannot be read with this TYPEDTRADER_DB_ENCRYPTION_KEY');
  });

  it('comes up on a database that is still empty', async () => {
    const module = await freshDatabase(directory, 'a key');
    await module.initializeDatabase();
    expect(module.db, 'a first start has no credentials to read, and must not fail for that').toBeDefined();
  });
});
