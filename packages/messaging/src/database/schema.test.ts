import {drizzle} from 'drizzle-orm/node-sqlite';
import {migrate} from 'drizzle-orm/node-sqlite/migrator';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import {describe, expect, it} from 'vitest';
import {accounts, strategies} from './schema.js';

/** A fresh database with every migration applied, and the key the credentials are encrypted under. */
function createDatabase() {
  process.env.TYPEDTRADER_DB_ENCRYPTION_KEY = 'a key only this test knows';
  const sqlite = new DatabaseSync(':memory:');
  const db = drizzle({client: sqlite});
  migrate(db, {migrationsFolder: path.join(import.meta.dirname, '../../migrations')});
  return {db, sqlite};
}

describe('accounts', () => {
  it('encrypts the credentials in the file and hands them back as they were stored', () => {
    const {db, sqlite} = createDatabase();
    const stored = db
      .insert(accounts)
      .values({
        apiKey: 'PKSECRETKEY123',
        apiSecret: 'SECRETVALUE456',
        brokerAccountId: 'U1234567',
        exchange: 'Alpaca',
        name: 'live',
        userId: 'u',
      })
      .returning()
      .get();

    expect(stored.apiKey, 'what a caller stores is what it reads back').toBe('PKSECRETKEY123');
    expect(stored.brokerAccountId, 'the verified broker identity survives a restart').toBe('U1234567');
    expect(db.select().from(accounts).get()?.apiSecret).toBe('SECRETVALUE456');

    const raw = sqlite.prepare('select apiKey, apiSecret, brokerAccountId, name from accounts').get();
    expect(raw?.apiKey, 'the column holds no readable key').not.toBe('PKSECRETKEY123');
    expect(raw?.apiSecret, 'the column holds no readable secret').not.toBe('SECRETVALUE456');
    expect(String(raw?.apiKey), 'and nothing of it is left in the stored value').not.toContain('SECRETKEY');
    expect(raw?.brokerAccountId, 'the session binding is a durable account identifier').toBe('U1234567');
    expect(raw?.name, 'what is not a credential stays as it is').toBe('live');
  });
});

describe('strategies', () => {
  it('names the holdings of a stored ATR trail with their currency, and leaves other strategies alone', () => {
    const {db, sqlite} = createDatabase();
    const {id: accountId} = db
      .insert(accounts)
      .values({apiKey: 'k', apiSecret: 's', exchange: 'Alpaca', name: 'live', userId: 'u'})
      .returning()
      .get();
    const trail = {accountId, pair: '*', strategyName: '@typedtrader/strategy-atr-trail'};
    const other = {
      accountId,
      config: '{"symbols":["NET"]}',
      pair: '*',
      state: '{"stops":{"NET":"1"}}',
      strategyName: 'x',
    };
    db.insert(strategies)
      .values([
        {...trail, config: '{"symbols":["NET","META"],"atrMultiple":2}', state: '{"stops":{"NET":"350.51"}}'},
        {...trail, config: '{"symbols":["NET"]}'},
        other,
      ])
      .run();

    const migration = path.join(import.meta.dirname, '../../migrations/20261224110021_atr_trail_pairs/migration.sql');
    sqlite.exec(readFileSync(migration, 'utf-8'));

    const [stored, fresh, untouched] = db.select().from(strategies).all();
    expect(JSON.parse(stored?.config ?? '')).toEqual({atrMultiple: 2, symbols: ['NET/USD', 'META/USD']});
    expect(JSON.parse(stored?.state ?? ''), 'the floor of the stop is a string, as before').toEqual({
      stops: {'NET/USD': '350.51'},
    });
    expect(fresh).toMatchObject({config: '{"symbols":["NET/USD"]}', state: null});
    expect(untouched).toMatchObject(other);
  });
});
