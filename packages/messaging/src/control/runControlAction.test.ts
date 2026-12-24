import {AlpacaBrokerMock, TradingPair} from '@typedtrader/exchange';
import {beforeEach, describe, expect, it, vi} from 'vitest';
import {getAccountBrokerClient} from '../broker/getAccountBrokerClient.js';
import {db} from '../database/initializeDatabase.js';
import {Account} from '../database/models/Account.js';
import {Strategy, type StrategyAttributes} from '../database/models/Strategy.js';
import {accounts} from '../database/schema.js';
import type {StrategyStatus} from '../service/StrategyMonitor.js';
import {runControlAction} from './runControlAction.js';

vi.mock(import('../broker/getAccountBrokerClient.js'));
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
const BUY_ONCE = '@typedtrader/strategy-buy-once';
const ATR_TRAIL = '@typedtrader/strategy-atr-trail';

const createAccount = (isPaper: boolean, owner = userId) =>
  Account.create({
    apiKey: 'secret-key',
    apiSecret: 'secret-secret',
    exchange: 'Alpaca',
    isPaper,
    name: isPaper ? 'paper' : 'live',
    userId: owner,
  });

function setup() {
  const running = new Map<number, StrategyStatus>();
  const monitor = {
    statusOf: (id: number) => running.get(id) ?? 'stopped',
    subscribeToStrategy: vi.fn(async ({id}: StrategyAttributes) => {
      running.set(id, 'running');
    }),
    unsubscribeFromStrategy: vi.fn(async (id: number) => {
      running.delete(id);
    }),
  };
  const cancel = vi.fn<(pair: TradingPair, orderId: string) => Promise<void>>(async () => {});
  const buy = vi.fn<() => Promise<never>>().mockRejectedValue(new Error('reached the broker'));
  vi.mocked(getAccountBrokerClient).mockReturnValue(
    Object.assign(new AlpacaBrokerMock({balances: new Map()}), {
      cancelOrderById: cancel,
      getCandles: async () => [],
      getRecentCandlesForPairs: async () => new Map(),
      placeMarketOrder: buy,
    })
  );
  return {buy, cancel, monitor, run: (json: unknown) => runControlAction(json, userId, monitor)};
}

describe('runControlAction', {concurrent: false}, () => {
  beforeEach(() => {
    db.delete(accounts).run();
  });

  it('lists the accounts of the user without their keys', async () => {
    const {id} = createAccount(true);
    createAccount(false, 'telegram:7');

    expect(await setup().run({action: 'account.list'})).toEqual([
      {exchange: 'Alpaca', id, isPaper: true, name: 'paper'},
    ]);
  });

  it('adds, starts, lists and removes a strategy', async () => {
    const {monitor, run} = setup();
    const account = createAccount(true).id;

    const added = await run({account, action: 'strategy.add', pair: 'NET/USD', strategy: BUY_ONCE});
    const [row] = Strategy.findByAccountIds([account]);
    expect(row).toMatchObject({config: '{}', pair: 'NET,USD', strategyName: BUY_ONCE});
    const id = row?.id;
    expect(added).toEqual({id, status: 'running'});
    expect(await run({action: 'strategy.list'})).toEqual([
      {account, config: {}, id, pair: 'NET/USD', status: 'running', strategy: BUY_ONCE},
    ]);

    await expect(run({action: 'strategy.start', id}), 'it runs already').resolves.toMatchObject({status: 'running'});
    await run({action: 'strategy.remove', id});
    expect(monitor.unsubscribeFromStrategy).toHaveBeenCalledExactlyOnceWith(id);
    expect(await run({action: 'strategy.list'})).toEqual([]);
  });

  it('fails when a strategy was stored but did not start, so that nobody believes it trades', async () => {
    const {monitor, run} = setup();
    const account = createAccount(true).id;
    monitor.subscribeToStrategy.mockRejectedValueOnce(new Error('pair is taken'));

    await expect(run({account, action: 'strategy.add', pair: 'NET/USD', strategy: BUY_ONCE})).rejects.toThrow(
      /was added but did not start: pair is taken/
    );
    monitor.subscribeToStrategy.mockResolvedValueOnce();
    await expect(run({action: 'strategy.start', id: Strategy.findByAccountIds([account])[0]?.id})).rejects.toThrow(
      'did not start'
    );
  });

  it.each([
    [
      'a pair for a strategy that picks its own',
      {config: {symbols: ['NET/USD']}, pair: 'NET/USD', strategy: ATR_TRAIL},
    ],
    ['no pair for a strategy that needs one', {strategy: BUY_ONCE}],
    ['a config the strategy cannot read', {config: {buyAt: {}}, pair: 'NET/USD', strategy: BUY_ONCE}],
    ['a misspelled field', {cfg: {}, pair: 'NET/USD', strategy: BUY_ONCE}],
  ])('stores nothing for %s', async (_what, fields) => {
    const account = createAccount(true).id;

    await expect(setup().run({account, action: 'strategy.add', ...fields})).rejects.toThrow();
    expect(Strategy.findByAccountIds([account])).toEqual([]);
  });

  describe('on a live account', () => {
    const order = {action: 'order.place', pair: 'NET/USD', side: 'BUY', size: '1'};
    const cancelOrder = {action: 'order.cancel', orderId: '7', pair: 'NET/USD'};

    it('trades only when told that live is meant', async () => {
      const {buy, cancel, run} = setup();
      const account = createAccount(false).id;

      await expect(run({...order, account})).rejects.toThrow('"live": true');
      await expect(run({...cancelOrder, account, live: false})).rejects.toThrow('"live": true');
      expect(buy).not.toHaveBeenCalled();
      expect(cancel).not.toHaveBeenCalled();

      await expect(run({...order, account, live: true})).rejects.toThrow('reached the broker');
      await run({...cancelOrder, account, live: true});
      expect(cancel).toHaveBeenCalledWith(new TradingPair('NET', 'USD'), '7');
    });

    it('needs no confirmation to read or preview', async () => {
      const {run} = setup();
      const account = createAccount(false).id;

      expect(await run({account, action: 'balances'})).toEqual([]);
      expect(await run({...order, account, dryRun: true, limit: '100'})).toMatchObject({dryRun: true});
    });

    it('changes no strategy without being told that live is meant', async () => {
      const {monitor, run} = setup();
      const account = createAccount(false).id;
      const {id} = Strategy.create({accountId: account, config: '{}', pair: 'NET,USD', strategyName: BUY_ONCE});

      for (const action of [
        {account, action: 'strategy.add', pair: 'BTC/USD', strategy: BUY_ONCE},
        {action: 'strategy.start', id},
        {action: 'strategy.remove', id},
      ]) {
        await expect(run(action)).rejects.toThrow('"live": true');
      }
      expect(monitor.subscribeToStrategy).not.toHaveBeenCalled();
      expect(Strategy.findByAccountIds([account])).toHaveLength(1);
      await expect(run({action: 'strategy.start', id, live: true})).resolves.toMatchObject({status: 'running'});
    });
  });

  it('does not reach the account or the strategies of another user', async () => {
    const {run} = setup();
    const account = createAccount(true, 'telegram:7').id;
    const {id} = Strategy.create({accountId: account, config: '{}', pair: 'NET,USD', strategyName: BUY_ONCE});

    await expect(run({account, action: 'balances'})).rejects.toThrow('does not belong to you');
    await expect(run({action: 'strategy.remove', id})).rejects.toThrow('not found');
    expect(await run({action: 'strategy.list'})).toEqual([]);
  });

  it.each([[null], [{}], [{action: 'strategy.nope'}], [{account: 1, action: 'nope'}], [{action: 'balances'}]])(
    'refuses %j',
    async json => {
      await expect(setup().run(json)).rejects.toThrow();
    }
  );
});
