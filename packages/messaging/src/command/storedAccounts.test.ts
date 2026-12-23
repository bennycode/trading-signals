import type {AlpacaAPI} from '@typedtrader/exchange';
import {beforeEach, describe, expect, it, vi} from 'vitest';
import {db} from '../database/initializeDatabase.js';
import {Account} from '../database/models/Account.js';
import {Strategy} from '../database/models/Strategy.js';
import {Watch} from '../database/models/Watch.js';
import {accounts} from '../database/schema.js';
import {getAlpacaApi} from '../broker/getAlpacaApi.js';
import {strategyList} from './strategy/strategyList.js';
import {watchList} from './watch/watchList.js';

const {alpacaApi} = vi.hoisted(() => ({alpacaApi: vi.fn()}));

vi.mock(import('@typedtrader/exchange'), async importOriginal => ({
  ...(await importOriginal()),
  AlpacaAPI: alpacaApi as unknown as typeof AlpacaAPI,
}));
vi.mock(import('../database/initializeDatabase.js'), async () => {
  process.env.TYPEDTRADER_DB_ENCRYPTION_KEY = 'a key only this test knows';
  const {drizzle} = await import('drizzle-orm/node-sqlite');
  const {migrate} = await import('drizzle-orm/node-sqlite/migrator');
  const {DatabaseSync} = await import('node:sqlite');
  const {join} = await import('node:path');
  const db = drizzle({client: new DatabaseSync(':memory:')});
  migrate(db, {migrationsFolder: join(import.meta.dirname, '../../migrations')});
  return {db, initializeDatabase: vi.fn()};
});

const userId = 'telegram:42';

function createAccount(name: string, exchange: string, marketDataAccountId: number | null = null, owner = userId) {
  return Account.create({
    apiKey: `${name}-key`,
    apiSecret: `${name}-secret`,
    exchange,
    isPaper: true,
    marketDataAccountId,
    name,
    userId: owner,
  });
}

describe('with stored accounts', {concurrent: false}, () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.delete(accounts).run();
  });

  it('lists each strategy with its account and whether it runs', async () => {
    const [first, second] = [createAccount('main', 'Alpaca'), createAccount('other', 'Alpaca')];
    const add = (accountId: number, pair: string) =>
      Strategy.create({accountId, config: '{}', pair, strategyName: '@typedtrader/strategy-buy-once'});
    const running = add(first.id, 'BTC,USD');
    add(second.id, 'ETH,USD');

    const list = await strategyList(userId, id => (id === running.id ? 'running' : 'stopped'));

    expect(list).toMatch(/buy-once +running +main +BTC,USD/);
    expect(list).toMatch(/buy-once +stopped +other +ETH,USD/);
  });

  it.each([
    ['47649.05', '47649.5264905', '47649.5265'],
    ['0.00001234', '0.0000123412340000', '0.0000123412'],
    ['100', '105', '105'],
  ])(
    'shortens the alert price of a watch at %s without losing its distance',
    async (baselinePrice, alertPrice, shown) => {
      Watch.create({
        accountId: createAccount('main', 'Alpaca').id,
        alertPrice,
        baselinePrice,
        intervalMs: 60_000,
        pair: 'BTC,USD',
        thresholdDirection: 'up',
        thresholdType: 'percent',
        thresholdValue: '0.001',
      });

      expect(await watchList(userId)).toContain(`(${shown})`);
    }
  );

  it('reads reports with the keys of the Alpaca account itself or the one it is linked to', () => {
    const alpaca = createAccount('feed', 'Alpaca');
    const linked = createAccount('stocks', 'Trading212', alpaca.id);
    const keys = {apiKey: 'feed-key', apiSecret: 'feed-secret', usePaperTrading: true};

    getAlpacaApi(userId, alpaca.id);
    getAlpacaApi(userId, linked.id);

    expect(alpacaApi.mock.calls).toEqual([[keys], [keys]]);
  });

  it('never sends the keys of another broker or another user to Alpaca', () => {
    const alone = createAccount('alone', 'Trading212');
    const foreign = createAccount('foreign', 'Alpaca', null, 'telegram:7');
    const linkedToForeign = createAccount('linked', 'Trading212', foreign.id);

    expect(() => getAlpacaApi(userId, alone.id)).toThrow('not linked to an Alpaca account');
    expect(() => getAlpacaApi(userId, foreign.id)).toThrow('does not belong to you');
    expect(() => getAlpacaApi(userId, linkedToForeign.id)).toThrow('does not belong to you');
    expect(alpacaApi).not.toHaveBeenCalled();
  });
});
