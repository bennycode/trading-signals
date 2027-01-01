import {
  AlpacaBrokerMock,
  EODHDMarketData,
  getAuthenticatedBrokerClient,
  TradingPair,
  type Candle,
} from '@typedtrader/exchange';
import Big from 'big.js';
import {AtrTrail, BuyOnce, SP500HeatmapReport} from 'trading-strategies';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {extraMarketDataOf} from '../broker/extraMarketData.js';
import {getAccountBrokerClient, getVerifiedBrokerAccountId} from '../broker/getAccountBrokerClient.js';
import {accountAdd} from '../command/account/accountAdd.js';
import {accountEdit} from '../command/account/accountEdit.js';
import {accountRemove} from '../command/account/accountRemove.js';
import {marketDataList} from '../command/marketData/marketDataList.js';
import {marketDataRemove} from '../command/marketData/marketDataRemove.js';
import {db} from '../database/initializeDatabase.js';
import {Account} from '../database/models/Account.js';
import {SqliteOrderJournal} from '../database/models/AccountLedgerStores.js';
import {Report} from '../database/models/Report.js';
import {Strategy} from '../database/models/Strategy.js';
import {Watch} from '../database/models/Watch.js';
import {accounts, marketDataSources} from '../database/schema.js';
import type {logger} from '../logger.js';
import {StopFillReporter} from '../notify/StopFillReporter.js';
import {AccountLifecycle} from './AccountLifecycle.js';
import {PlatformDispatcher} from './PlatformDispatcher.js';

vi.mock(import('@typedtrader/exchange'), async importOriginal => ({
  ...(await importOriginal()),
  getAuthenticatedBrokerClient: vi.fn(),
}));
vi.mock(import('../broker/getAccountBrokerClient.js'));
vi.mock(import('../logger.js'), () => ({
  logger: {debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn()} as unknown as typeof logger,
}));
vi.mock(import('../database/initializeDatabase.js'), async () => {
  const {drizzle} = await import('drizzle-orm/node-sqlite');
  const {migrate} = await import('drizzle-orm/node-sqlite/migrator');
  const {DatabaseSync} = await import('node:sqlite');
  const {join} = await import('node:path');
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON');
  const db = drizzle({client: sqlite});
  migrate(db, {migrationsFolder: join(import.meta.dirname, '../../migrations')});
  return {db, initializeDatabase: vi.fn()};
});

const userId = 'telegram:42';
const pair = new TradingPair('BTC', 'USD');
const candle = {
  base: 'BTC',
  close: '100',
  counter: 'USD',
  high: '101',
  low: '99',
  open: '100',
  openTimeInISO: '2026-01-01T00:00:00.000Z',
  openTimeInMillis: Date.UTC(2026, 0, 1),
  sizeInMillis: 60_000,
  volume: '1',
};

function createAccount(name: string, marketDataAccountId: number | null = null) {
  const exchange = marketDataAccountId === null ? 'Alpaca' : 'Trading212';
  return Account.create({apiKey: 'key', apiSecret: 'secret', exchange, marketDataAccountId, name, userId});
}

function setup() {
  const account = createAccount('paper');
  const broker = Object.assign(
    new AlpacaBrokerMock({balances: new Map([['USD', {available: new Big(1000), hold: new Big(0)}]])}),
    {getCandles: async () => [], getRecentCandlesForPairs: async () => new Map<string, Candle[]>()}
  );
  vi.mocked(getAccountBrokerClient).mockReturnValue(broker);
  vi.mocked(getAuthenticatedBrokerClient).mockResolvedValue(broker);
  vi.mocked(getVerifiedBrokerAccountId).mockResolvedValue(null);
  const dispatcher = new PlatformDispatcher(new Map());
  const sent = vi.spyOn(dispatcher, 'sendToUser').mockResolvedValue(true);
  const fills = new StopFillReporter([]);
  const lifecycle = new AccountLifecycle(dispatcher, fills);
  const remove = () => accountRemove(String(account.id), userId, lifecycle);
  return {account, broker, fills, lifecycle, remove, sent};
}

function createStrategy(accountId: number) {
  return Strategy.create({
    accountId,
    config: '{"buyAt":"100","quantity":"1"}',
    pair: pair.asString(','),
    strategyName: BuyOnce.NAME,
  });
}

function schedule(accountId: number) {
  return Report.create({accountId, config: '{}', intervalMs: 60_000, reportName: SP500HeatmapReport.NAME, userId});
}

describe('AccountLifecycle', {concurrent: false}, () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('TYPEDTRADER_DB_ENCRYPTION_KEY', 'only for this test');
    db.delete(accounts).run();
    db.delete(marketDataSources).run();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it('creates an account without a separate market-data source and follows its fills immediately', async () => {
    const {broker, fills, lifecycle} = setup();
    const listen = vi.spyOn(broker, 'watchOrders');
    const response = await accountAdd('new Alpaca true key secret', userId, lifecycle);

    expect(response).toContain('created successfully');
    const added = Account.findByUserId(userId).find(row => row.name === 'new');
    expect(added).toMatchObject({isPaper: true, marketDataAccountId: null});
    expect(listen).toHaveBeenCalledOnce();
    fills.stop();
  });

  it('rejects invalid modes and unowned or incompatible feeds before contacting a broker', async () => {
    const {account, lifecycle} = setup();
    expect(await accountAdd('new Alpaca typo key secret', userId, lifecycle)).toContain('Invalid account mode');
    const request = `new Trading212 false key secret ${account.id}`;
    expect(await accountAdd(request, 'telegram:7', lifecycle)).toContain('not found');
    expect(await accountAdd(request, userId, lifecycle)).toContain('both be paper or both be live');
    expect(getAuthenticatedBrokerClient).not.toHaveBeenCalled();
    expect(Account.findByUserId(userId)).toHaveLength(1);
  });

  it('does not save a linked account if its market-data source is removed during authentication', async () => {
    const {account, broker, lifecycle, remove} = setup();
    const login = Promise.withResolvers<typeof broker>();
    vi.mocked(getAuthenticatedBrokerClient).mockReturnValueOnce(login.promise);
    const adding = accountAdd(`new Trading212 true key secret ${account.id}`, userId, lifecycle);

    await remove();
    login.resolve(broker);

    expect(await adding).toContain('not found');
    expect(Account.findByUserId(userId)).toEqual([]);
  });

  it('says that stops stay at the broker when it removes a strategy that leaves them there', async () => {
    const {account, lifecycle, remove} = setup();
    createStrategy(account.id);
    expect(await remove()).not.toContain('stay at the broker');

    const other = createAccount('trailed');
    Strategy.create({
      accountId: other.id,
      config: '{"atrMultiple":3,"symbols":["NET/USD"]}',
      pair: '*',
      strategyName: AtrTrail.NAME,
    });
    expect(await accountRemove(String(other.id), userId, lifecycle)).toContain('stay at the broker');
  });

  it('detaches the strategy, watch and stop-fill listeners before the database cascades', async () => {
    const {account, broker, fills, lifecycle, remove, sent} = setup();
    const strategy = createStrategy(account.id);
    const watch = Watch.create({
      accountId: account.id,
      alertPrice: '100',
      baselinePrice: '99',
      intervalMs: 60_000,
      pair: pair.asString(','),
      thresholdDirection: 'up',
      thresholdType: 'absolute',
      thresholdValue: '1',
    });
    await lifecycle.strategyMonitor.subscribeToStrategy(strategy);
    await lifecycle.watchMonitor.subscribeToWatch(watch);
    await fills.sync();
    const unwatch = vi.spyOn(broker, 'unwatchCandles');
    const unwatchOrders = vi.spyOn(broker, 'unwatchOrders');
    const destroy = vi.spyOn(Account, 'destroy');

    expect(await remove()).toContain('removed successfully');

    expect(unwatch).toHaveBeenCalledTimes(2);
    expect(unwatchOrders).toHaveBeenCalledTimes(2);
    expect(unwatchOrders).toHaveBeenCalledBefore(destroy);
    expect(broker.eventNames()).toEqual([]);
    expect(Account.findByPk(account.id)).toBeUndefined();
    expect(Strategy.findByPk(strategy.id)).toBeUndefined();
    expect(Watch.findByPk(watch.id)).toBeUndefined();
    const read = vi.spyOn(broker, 'listBalances');
    broker.processCandle(candle);
    await new Promise(resolve => setImmediate(resolve));
    expect(read).not.toHaveBeenCalled();
    expect(sent).not.toHaveBeenCalled();
  });

  it('retains the account and journal until the broker confirms a cancellation, then allows a retry', async () => {
    const {account, broker, lifecycle, remove} = setup();
    const strategy = createStrategy(account.id);
    await lifecycle.strategyMonitor.subscribeToStrategy(strategy);
    broker.processCandle(candle);
    await vi.waitFor(async () => expect(await broker.getOpenOrders(pair)).toHaveLength(1));
    const journal = new SqliteOrderJournal(db, account.id);
    const cancel = vi.spyOn(broker, 'cancelOrderById').mockResolvedValueOnce(undefined);

    expect(await remove()).toContain('still being cancelled');
    expect(Account.findByPk(account.id)).toBeDefined();
    expect(Strategy.findByPk(strategy.id)).toBeDefined();
    expect(await journal.all()).toMatchObject([{status: 'cancelling'}]);

    // The broker confirms the cancellation after the first request returned.
    cancel.mockRestore();
    const [order] = await broker.getOpenOrders(pair);
    await broker.cancelOrderById(pair, order!.id);
    expect(await remove()).toContain('removed successfully');
    expect(Account.findByPk(account.id)).toBeUndefined();
    expect(await journal.all()).toEqual([]);
  });

  it('rejects malformed, missing and unowned ids before stopping anything', async () => {
    const {account, lifecycle} = setup();
    const stop = vi.spyOn(lifecycle.strategyMonitor, 'stopForAccount');
    for (const id of [`${account.id}abc`, `${account.id}.7`, `${account.id} 2`, '']) {
      expect(await accountRemove(id, userId, lifecycle)).toContain('Invalid ID');
    }
    expect(await accountRemove(String(account.id), 'telegram:7', lifecycle)).toContain('not found');
    expect(await accountRemove(String(account.id + 1), userId, lifecycle)).toContain('not found');
    expect(stop).not.toHaveBeenCalled();
    expect(Account.findByPk(account.id)).toBeDefined();
  });

  it('prevents a second removal or a late strategy start while shutdown is pending', async () => {
    const {account, lifecycle, remove} = setup();
    const pending = Promise.withResolvers<void>();
    const stop = vi.spyOn(lifecycle.strategyMonitor, 'stopForAccount').mockReturnValueOnce(pending.promise);
    const row = createStrategy(account.id);
    const first = remove();
    expect(await remove()).toContain('already being removed');
    await lifecycle.strategyMonitor.subscribeToStrategy(row);
    expect(getAccountBrokerClient).not.toHaveBeenCalled();
    expect(stop).toHaveBeenCalledOnce();
    expect(Account.findByPk(account.id)).toBeDefined();
    pending.resolve();
    expect(await first).toContain('removed successfully');
  });

  it('protects strategies using this feed and leaves the linked account intact when it becomes idle', async () => {
    const {account, lifecycle, remove} = setup();
    const linked = createAccount('linked', account.id);
    const dependent = createStrategy(linked.id);
    const stop = vi.spyOn(lifecycle.strategyMonitor, 'stopForAccount');

    expect(await remove()).toContain('still uses this market-data feed');
    expect(stop).not.toHaveBeenCalled();
    expect(Account.findByPk(linked.id)?.marketDataAccountId).toBe(account.id);
    Strategy.destroy(dependent.id);

    expect(await remove()).toContain('removed successfully');
    expect(Account.findByPk(linked.id)?.marketDataAccountId).toBeNull();
  });

  it('updates validated credentials and reconnects active subscriptions under the new keys', async () => {
    const {account, broker, fills, lifecycle} = setup();
    const linked = createAccount('linked', account.id);
    createAccount('unrelated');
    const strategies = vi.spyOn(lifecycle.strategyMonitor, 'restartForAccount');
    const watches = vi.spyOn(lifecycle.watchMonitor, 'restartForAccount');
    const listen = vi.spyOn(broker, 'watchOrders');
    const unlisten = vi.spyOn(broker, 'unwatchOrders');
    await fills.sync();

    const result = await accountEdit(`${account.id} new-key new-secret`, userId, lifecycle);

    expect(result.accountId).toBe(account.id);
    expect(Account.findByPk(account.id)).toMatchObject({apiKey: 'new-key', apiSecret: 'new-secret'});
    expect(strategies.mock.calls).toEqual([[account.id], [linked.id]]);
    expect(watches.mock.calls).toEqual([[account.id], [linked.id]]);
    expect(unlisten).toHaveBeenCalledOnce();
    expect(listen).toHaveBeenCalledTimes(4);
    fills.stop();
  });

  it('leaves stored credentials and running subscriptions untouched when validation fails', async () => {
    const {account, lifecycle} = setup();
    const strategies = vi.spyOn(lifecycle.strategyMonitor, 'restartForAccount');
    vi.mocked(getAuthenticatedBrokerClient).mockRejectedValueOnce(new Error('Login failed'));

    const result = await accountEdit(`${account.id} invalid invalid`, userId, lifecycle);

    expect(result.message).toContain('Login failed');
    expect(result.accountId).toBeUndefined();
    expect(Account.findByPk(account.id)).toMatchObject({apiKey: 'key', apiSecret: 'secret'});
    expect(strategies).not.toHaveBeenCalled();
  });

  it.each(['pending', 'complete'])('rejects a credential edit that finishes while removal is %s', async state => {
    const {account, broker, lifecycle, remove} = setup();
    const login = Promise.withResolvers<typeof broker>();
    vi.mocked(getAuthenticatedBrokerClient).mockReturnValueOnce(login.promise);
    const update = vi.spyOn(Account, 'update');
    const editing = accountEdit(`${account.id} new-key new-secret`, userId, lifecycle);
    const shutdown = Promise.withResolvers<void>();
    vi.spyOn(lifecycle.strategyMonitor, 'stopForAccount').mockReturnValueOnce(shutdown.promise);
    const removing = remove();
    if (state === 'complete') {
      shutdown.resolve();
      await removing;
    }

    login.resolve(broker);
    expect((await editing).message).toContain(state === 'complete' ? 'not found' : 'already being removed');
    expect(update).not.toHaveBeenCalled();
    shutdown.resolve();
    expect(await removing).toContain('removed successfully');
  });

  it('discards a late report, cancels its next run and leaves the other account scheduled', async () => {
    vi.useFakeTimers({toFake: ['Date', 'setTimeout', 'clearTimeout']});
    const {account, lifecycle, remove, sent} = setup();
    const other = createAccount('other');
    const report = schedule(account.id);
    const otherReport = schedule(other.id);
    const result = Promise.withResolvers<string>();
    const run = vi
      .spyOn(SP500HeatmapReport.prototype, 'run')
      .mockResolvedValue('other')
      .mockReturnValueOnce(result.promise);
    await lifecycle.reportScheduler.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledTimes(2);

    expect(await remove()).toContain('removed successfully');
    result.resolve('late');
    lifecycle.reportScheduler.scheduleReport(report, {runImmediately: true});
    await vi.advanceTimersByTimeAsync(60_000);

    expect(Report.findByPk(report.id)).toBeUndefined();
    expect(Report.findByPk(otherReport.id)).toBeDefined();
    expect(run).toHaveBeenCalledTimes(3);
    expect(sent.mock.calls).toEqual([
      [userId, 'other'],
      [userId, 'other'],
    ]);
    expect(vi.getTimerCount()).toBe(1);
    lifecycle.reportScheduler.stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  describe('market data sources', () => {
    function setupSources() {
      const {account, lifecycle} = setup();
      const borrower = createAccount('borrower', account.id);
      const answer = vi.spyOn(EODHDMarketData.prototype, 'getLatestCandle').mockResolvedValue(candle);
      const restart = vi.spyOn(lifecycle.strategyMonitor, 'restartForAccount').mockResolvedValue();
      const restartWatches = vi.spyOn(lifecycle.watchMonitor, 'restartForAccount').mockResolvedValue();
      return {answer, borrower, lifecycle, restart, restartWatches};
    }

    it('saves a key that works, encrypted, and restarts the accounts that borrow their feed', async () => {
      const {borrower, lifecycle, restart, restartWatches} = setupSources();

      await lifecycle.addMarketData(userId, 'EODHD', 'eodhd-key');

      expect(extraMarketDataOf(userId)).toEqual([expect.any(EODHDMarketData)]);
      expect(await marketDataList(userId)).toContain('EODHD');
      expect(await marketDataList(userId), 'a list in a chat shows no key').not.toContain('eodhd-key');
      expect(restart.mock.calls, 'the account with a feed of its own keeps running').toEqual([[borrower.id]]);
      expect(restartWatches.mock.calls).toEqual([[borrower.id]]);
      const [raw] = db.all<{apiKey: string}>('select apiKey from market_data_sources');
      expect(raw?.apiKey).toMatch(/^v1:/);
    });

    it('saves nothing when the key is refused', async () => {
      const {answer, lifecycle, restart} = setupSources();
      answer.mockRejectedValue(new Error('401 Unauthorized'));

      await expect(lifecycle.addMarketData(userId, 'EODHD', 'wrong')).rejects.toThrow('401');

      expect(extraMarketDataOf(userId)).toEqual([]);
      expect(restart).not.toHaveBeenCalled();
    });

    it('shares one source between accounts until its key is replaced', async () => {
      const {lifecycle} = setupSources();
      await lifecycle.addMarketData(userId, 'EODHD', 'first');
      const [first] = extraMarketDataOf(userId);
      expect(extraMarketDataOf(userId)[0], 'its cache saves requests of the daily quota').toBe(first);

      await lifecycle.addMarketData(userId, 'EODHD', 'second');

      expect(extraMarketDataOf(userId)).toHaveLength(1);
      expect(extraMarketDataOf(userId)[0]).not.toBe(first);
    });

    it('is removed by its owner only', async () => {
      const {borrower, lifecycle, restart} = setupSources();
      const id = await lifecycle.addMarketData(userId, 'EODHD', 'eodhd-key');
      restart.mockClear();

      expect(await marketDataRemove(String(id), 'telegram:7', lifecycle)).toContain('not found');
      expect(extraMarketDataOf(userId)).toHaveLength(1);
      expect(extraMarketDataOf('telegram:7'), 'nobody else is served from the key').toEqual([]);

      expect(await marketDataRemove(String(id), userId, lifecycle)).toContain('removed');
      expect(extraMarketDataOf(userId)).toEqual([]);
      expect(restart.mock.calls).toEqual([[borrower.id]]);
    });
  });
});
