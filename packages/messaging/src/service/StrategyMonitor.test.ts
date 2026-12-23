import {describe, it, expect, vi, beforeEach, onTestFinished} from 'vitest';
import {OrderPosition, OrderSide} from '@typedtrader/exchange';
import {AccountLedger, AccountRuntime} from 'trading-strategies';
import {SqliteOrderJournal} from '../database/models/AccountLedgerStores.js';
import {logger} from '../logger.js';
import type * as Exchange from '@typedtrader/exchange';
import type {Fill, getBrokerClient, TradingPair} from '@typedtrader/exchange';
import type {Mock} from 'vitest';

type ExchangeModule = typeof Exchange;
import type {createStrategy, Strategy as TradingStrategy} from 'trading-strategies';
import type {MessagingPlatform} from '../platform/MessagingPlatform.js';
import type {Account} from '../database/models/Account.js';
import type {Strategy, StrategyAttributes} from '../database/models/Strategy.js';

/** The parts of a real strategy the monitor touches. */
type StrategyMock = {
  config: Record<string, unknown>;
  onFinish: (() => void) | undefined;
  onMessage: ((text: string) => void) | undefined;
  onSave: (() => void) | undefined;
  restoreState: Mock<TradingStrategy['restoreState']>;
  state: Record<string, unknown> | null;
};

const {mockAccountModel, mockStrategy, mockStrategyModel} = vi.hoisted(() => {
  const strategy: StrategyMock = {
    config: {threshold: 10},
    onFinish: undefined,
    onMessage: undefined,
    onSave: undefined,
    restoreState: vi.fn<TradingStrategy['restoreState']>(),
    state: {position: 'long'},
  };
  return {
    mockAccountModel: {findByPk: vi.fn()},
    mockStrategy: strategy,
    mockStrategyModel: {
      destroy: vi.fn(),
      findAllOrderedById: vi.fn((): StrategyAttributes[] => []),
      findByAccountIds: vi.fn(),
      findByPk: vi.fn<(id: number) => StrategyAttributes | undefined>(),
      updateConfig: vi.fn(),
      updateState: vi.fn(),
    },
  };
});

vi.mock(import('@typedtrader/exchange'), async importActual => {
  const actual = await importActual();
  return {
    ...actual,
    getBrokerClient: vi.fn(() => ({toSymbolPair: async (pair: unknown) => pair})) as unknown as typeof getBrokerClient,
    TradingPair: {fromString: vi.fn(() => ({base: 'BTC', counter: 'USD'}))} as unknown as typeof TradingPair,
  };
});

vi.mock(import('trading-strategies'), async importActual => {
  const actual = await importActual();
  return {
    ...actual,
    createStrategy: vi.fn(() => mockStrategy) as unknown as typeof createStrategy,
  };
});

vi.mock(import('../logger.js'), () => ({
  logger: {debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn()} as unknown as typeof logger,
}));

/** A real database in memory, so account strategies keep their owners and journal as in production. */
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

vi.mock(import('../database/models/Account.js'), () => ({
  Account: mockAccountModel as unknown as typeof Account,
}));

vi.mock(import('../database/models/Strategy.js'), () => ({
  Strategy: mockStrategyModel as unknown as typeof Strategy,
}));

const {STRATEGY_ERROR_LOG_MESSAGE, StrategyMonitor} = await import('./StrategyMonitor.js');
const {formatStrategyMessage} = await import('./strategyMessages.js');
const {createStrategy: createStrategyMock} = await import('trading-strategies');
const {PlatformDispatcher} = await import('./PlatformDispatcher.js');
const {TradingPair: RealTradingPair} = await vi.importActual<ExchangeModule>('@typedtrader/exchange');

/** Wraps `toBeDefined` in an assertion function so the check also narrows the type. */
function expectDefined<T>(value: T): asserts value is Exclude<T, undefined> {
  expect(value).toBeDefined();
}

function createMockPlatform(): MessagingPlatform {
  return {
    commandList: [],
    platformInfo: {botAddress: ''},
    registerCommand: vi.fn(),
    sendMessage: vi.fn(),
    start: vi.fn(),
    stop: vi.fn(),
  };
}

/** Runs candle strategies nowhere, keeping the runtime that was asked so a test can make it report. */
function stubCandleRuns() {
  const stop = vi.fn<(options?: {cancelOpenOrders: boolean}) => Promise<void>>().mockResolvedValue(undefined);
  const runtimes: AccountRuntime[] = [];
  const addOnCandles = vi.spyOn(AccountRuntime.prototype, 'addOnCandles').mockImplementation(async function (
    this: AccountRuntime
  ) {
    runtimes.push(this);
    return stop;
  });
  // This package's tests do not restore spies on their own.
  onTestFinished(() => addOnCandles.mockRestore());
  return {addOnCandles, runtimes, stop};
}

function createStrategyRow(overrides: Partial<StrategyAttributes> = {}): StrategyAttributes {
  return {
    accountId: 7,
    config: '{"threshold":10}',
    createdAt: null,
    id: 1,
    pair: 'BTC,USD',
    state: null,
    strategyName: '@typedtrader/strategy-trailing-stop',
    ...overrides,
  };
}

describe('formatStrategyMessage', () => {
  it('formats messages as "<name> (<pair>): <text>"', () => {
    expect(formatStrategyMessage('TrailingStop', 'BTC-USD', 'attached')).toBe('TrailingStop (BTC-USD): attached');
  });

  it('passes the text through verbatim, including punctuation and special characters', () => {
    const text = 'Trailing stop: close 90 <= peak 100 - 10% (target 90)';
    expect(formatStrategyMessage('MyStrat', 'ETH-USD', text)).toBe(`MyStrat (ETH-USD): ${text}`);
  });
});

describe('StrategyMonitor platform routing', () => {
  it('routes a strategy message to the platform whose prefix matches the userId', async () => {
    const telegram = createMockPlatform();
    const platforms = new Map<string, MessagingPlatform>();
    platforms.set('telegram', telegram);

    const userId = 'telegram:42';
    const message = formatStrategyMessage('Trail', 'BTC-USD', 'attached');
    const platform = platforms.get(userId.split(':')[0] ?? '');
    await platform?.sendMessage(userId, message);

    expect(telegram.sendMessage).toHaveBeenCalledTimes(1);
    expect(telegram.sendMessage).toHaveBeenCalledWith(userId, message);
  });

  it('returns no platform when the userId prefix is unknown', () => {
    const platforms = new Map<string, MessagingPlatform>();
    platforms.set('telegram', createMockPlatform());

    const userId = 'discord:99';
    expect(platforms.get(userId.split(':')[0] ?? '')).toBeUndefined();
  });
});

describe('StrategyMonitor.restartForAccount', {concurrent: false}, () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockStrategy.state = {position: 'long'};
    mockStrategy.config = {threshold: 10};
    mockAccountModel.findByPk.mockReturnValue({
      apiKey: 'key',
      apiSecret: 'secret',
      exchange: 'alpaca',
      id: 7,
      isPaper: true,
      userId: 'telegram:42',
    });
  });

  it('persists state, stops without cancelling orders, and re-subscribes an active session', async () => {
    const {addOnCandles, stop} = stubCandleRuns();
    const monitor = new StrategyMonitor(new PlatformDispatcher(new Map()));
    const row = createStrategyRow();
    await monitor.subscribeToStrategy(row);
    expect(addOnCandles).toHaveBeenCalledTimes(1);

    const freshRow = createStrategyRow({state: '{"position":"short"}'});
    mockStrategyModel.findByAccountIds.mockReturnValue([row]);
    mockStrategyModel.findByPk.mockReturnValue(freshRow);

    await monitor.restartForAccount(7);

    expect(mockStrategyModel.updateState).toHaveBeenCalledWith(1, JSON.stringify({position: 'long'}));
    expect(stop).toHaveBeenCalledWith({cancelOpenOrders: false});
    expect(mockStrategyModel.findByPk).toHaveBeenCalledWith(1);
    expect(addOnCandles, 'started again from the freshly loaded row').toHaveBeenCalledTimes(2);
    await monitor.stop();
  });

  it('skips rows that have no active session', async () => {
    const {stop} = stubCandleRuns();
    const monitor = new StrategyMonitor(new PlatformDispatcher(new Map()));
    mockStrategyModel.findByAccountIds.mockReturnValue([createStrategyRow({id: 99})]);

    await monitor.restartForAccount(7);

    expect(stop).not.toHaveBeenCalled();
    expect(mockStrategyModel.findByPk).not.toHaveBeenCalled();
    expect(mockStrategyModel.updateState).not.toHaveBeenCalled();
  });
});

describe('StrategyMonitor.stopForAccount', {concurrent: false}, () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAccountModel.findByPk.mockImplementation((id: number) => ({
      apiKey: 'key',
      apiSecret: 'secret',
      exchange: 'Alpaca',
      id,
      isPaper: true,
      userId: 'telegram:42',
    }));
    mockStrategyModel.findByAccountIds.mockReturnValue([]);
    mockStrategyModel.findByPk.mockImplementation(id => createStrategyRow({id}));
  });

  it('stops both kinds of strategy and closes only the removed account, leaving deletion to the caller', async () => {
    const {stop} = stubCandleRuns();
    const stopPortfolio = vi.fn();
    const add = vi.spyOn(AccountRuntime.prototype, 'add').mockReturnValue(stopPortfolio);
    const close = vi.spyOn(AccountLedger.prototype, 'stop');
    onTestFinished(() => add.mockRestore());
    onTestFinished(() => close.mockRestore());
    const monitor = new StrategyMonitor(new PlatformDispatcher(new Map()));
    await monitor.subscribeToStrategy(createStrategyRow({id: 5}));
    await monitor.subscribeToStrategy(
      createStrategyRow({config: '{}', id: 6, pair: '*', strategyName: '@typedtrader/strategy-momentum-portfolio'})
    );
    await monitor.subscribeToStrategy(createStrategyRow({accountId: 8, id: 7}));

    await monitor.stopForAccount(7);

    expect(stop).toHaveBeenCalledExactlyOnceWith({cancelOpenOrders: true});
    expect(stopPortfolio).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
    expect(mockStrategyModel.destroy).not.toHaveBeenCalled();
    await monitor.stop();
    expect(stop).toHaveBeenLastCalledWith({cancelOpenOrders: false});
    expect(close).toHaveBeenCalledTimes(2);
  });

  it('waits for a pending start and blocks later starts and restarts until account removal finishes', async () => {
    const {addOnCandles, stop} = stubCandleRuns();
    const run = Promise.withResolvers<typeof stop>();
    addOnCandles.mockReturnValueOnce(run.promise);
    const removing = new Set<number>();
    const monitor = new StrategyMonitor(new PlatformDispatcher(new Map()), removing);
    const starting = monitor.subscribeToStrategy(createStrategyRow({id: 5}));
    await vi.waitFor(() => expect(addOnCandles).toHaveBeenCalled());

    // A duplicate from startup must not overwrite the pending run that removal needs to wait for.
    await monitor.subscribeToStrategy(createStrategyRow({id: 5}));
    removing.add(7);
    const stopping = monitor.stopForAccount(7);
    await monitor.subscribeToStrategy(createStrategyRow({id: 6}));
    await monitor.restartForAccount(7);
    run.resolve(stop);
    await Promise.all([starting, stopping]);

    expect(addOnCandles).toHaveBeenCalledOnce();
    expect(stop).toHaveBeenCalledExactlyOnceWith({cancelOpenOrders: true});
  });

  it('does not revive a strategy when an earlier credential restart finishes during removal', async () => {
    const {addOnCandles, stop} = stubCandleRuns();
    const removing = new Set<number>();
    const monitor = new StrategyMonitor(new PlatformDispatcher(new Map()), removing);
    const row = createStrategyRow();
    mockStrategyModel.findByAccountIds.mockReturnValue([row]);
    await monitor.subscribeToStrategy(row);
    const paused = Promise.withResolvers<void>();
    stop.mockReturnValueOnce(paused.promise);
    const restarting = monitor.restartForAccount(7);
    await vi.waitFor(() => expect(stop).toHaveBeenCalled());

    removing.add(7);
    const stopping = monitor.stopForAccount(7);
    paused.resolve();
    await Promise.all([restarting, stopping]);

    expect(addOnCandles).toHaveBeenCalledOnce();
    expect(stop).toHaveBeenCalledExactlyOnceWith({cancelOpenOrders: false});
  });

  it('keeps the session and runtime for retry if a credential restart fails to stop them during removal', async () => {
    const {addOnCandles, stop} = stubCandleRuns();
    const close = vi.spyOn(AccountLedger.prototype, 'stop');
    onTestFinished(() => close.mockRestore());
    const removing = new Set<number>();
    const monitor = new StrategyMonitor(new PlatformDispatcher(new Map()), removing);
    const row = createStrategyRow();
    mockStrategyModel.findByAccountIds.mockReturnValue([row]);
    await monitor.subscribeToStrategy(row);
    const paused = Promise.withResolvers<void>();
    stop.mockReturnValueOnce(paused.promise);
    const first = monitor.restartForAccount(7);
    await vi.waitFor(() => expect(stop).toHaveBeenCalled());
    const second = monitor.restartForAccount(7);
    removing.add(7);
    const stopping = monitor.stopForAccount(7);

    paused.reject(new Error('could not stop'));
    await Promise.all([first, second, stopping].map(task => expect(task).rejects.toThrow('could not stop')));
    expect(close).not.toHaveBeenCalled();
    expect(addOnCandles).toHaveBeenCalledOnce();

    await monitor.stopForAccount(7);
    expect(stop.mock.calls).toEqual([[{cancelOpenOrders: false}], [{cancelOpenOrders: true}]]);
    expect(close).toHaveBeenCalledOnce();
  });

  it('only reconnects inactive strategies with journaled orders, and propagates an unconfirmed cancel', async () => {
    const journal = vi
      .spyOn(SqliteOrderJournal.prototype, 'all')
      .mockResolvedValue([
        {clientOrderId: 'c1', instrument: 'BTC/USD', slot: 'entry', status: 'placing', strategyId: '5', writtenAt: 1},
      ]);
    const clear = vi.spyOn(AccountRuntime.prototype, 'clear').mockRejectedValue(new Error('still being cancelled'));
    onTestFinished(() => journal.mockRestore());
    onTestFinished(() => clear.mockRestore());
    mockStrategyModel.findByAccountIds.mockReturnValue([createStrategyRow({id: 4}), createStrategyRow({id: 5})]);
    const monitor = new StrategyMonitor(new PlatformDispatcher(new Map()));

    await expect(monitor.stopForAccount(7)).rejects.toThrow('still being cancelled');

    expect(clear).toHaveBeenCalledExactlyOnceWith('5', expect.anything());
    expect(mockStrategyModel.destroy).not.toHaveBeenCalled();
  });

  it('can retry a failed strategy stop and a failed account teardown', async () => {
    const {stop} = stubCandleRuns();
    const close = vi.spyOn(AccountLedger.prototype, 'stop').mockRejectedValueOnce(new Error('failed to disconnect'));
    onTestFinished(() => close.mockRestore());
    const monitor = new StrategyMonitor(new PlatformDispatcher(new Map()));
    await monitor.subscribeToStrategy(createStrategyRow());
    stop.mockRejectedValueOnce(new Error('still being cancelled'));

    await expect(monitor.stopForAccount(7)).rejects.toThrow('still being cancelled');
    expect(close).not.toHaveBeenCalled();
    await expect(monitor.stopForAccount(7)).rejects.toThrow('failed to disconnect');
    await monitor.stopForAccount(7);

    expect(stop).toHaveBeenCalledTimes(2);
    expect(close).toHaveBeenCalledTimes(2);
  });
});

describe('StrategyMonitor candle strategies', {concurrent: false}, () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAccountModel.findByPk.mockReturnValue({
      apiKey: 'key',
      apiSecret: 'secret',
      exchange: 'alpaca',
      id: 7,
      isPaper: true,
      userId: 'telegram:42',
    });
  });

  it('runs on its account runtime under its row id, on its pair', async () => {
    const {addOnCandles} = stubCandleRuns();
    const monitor = new StrategyMonitor(new PlatformDispatcher(new Map()));

    await monitor.subscribeToStrategy(createStrategyRow({id: 5}));

    expect(addOnCandles).toHaveBeenCalledWith(mockStrategy, expect.objectContaining({id: '5'}));
    await monitor.stop();
  });

  it("runs a pair saved under the broker's own ticker under the name its position is reported by", async () => {
    const {addOnCandles} = stubCandleRuns();
    const {getBrokerClient} = await import('@typedtrader/exchange');
    const symbol = {base: 'META', counter: 'USD'};
    vi.mocked(getBrokerClient).mockReturnValueOnce({
      toSymbolPair: async () => symbol,
    } as unknown as ReturnType<typeof getBrokerClient>);
    const monitor = new StrategyMonitor(new PlatformDispatcher(new Map()));

    await monitor.subscribeToStrategy(createStrategyRow({id: 5, pair: 'FB_US_EQ,USD'}));

    expect(addOnCandles).toHaveBeenCalledWith(mockStrategy, {id: '5', pair: symbol});
    await monitor.stop();
  });

  it('gives the runtime its broker as the source of candles', async () => {
    const monitor = new StrategyMonitor(new PlatformDispatcher(new Map()));

    const outcome = await monitor.subscribeToStrategy(createStrategyRow({id: 5})).catch((error: unknown) => error);

    expect(String(outcome), 'whatever the stand-in broker cannot do, candles are not what is missing').not.toMatch(
      /no candle source/
    );
    await monitor.stop();
  });

  it('relays what the strategy says to the user', async () => {
    stubCandleRuns();
    const dispatcher = new PlatformDispatcher(new Map());
    const sendToAccount = vi.spyOn(dispatcher, 'sendToAccount').mockResolvedValue(true);
    const monitor = new StrategyMonitor(dispatcher);
    await monitor.subscribeToStrategy(createStrategyRow({id: 5}));

    mockStrategy.onMessage?.('buying');

    await vi.waitFor(() => expect(sendToAccount).toHaveBeenCalledWith(7, expect.stringContaining('buying')));
    await monitor.stop();
  });

  it('continues from the saved state, and from none when nothing was saved', async () => {
    mockStrategy.restoreState.mockClear();
    stubCandleRuns();
    const monitor = new StrategyMonitor(new PlatformDispatcher(new Map()));

    await monitor.subscribeToStrategy(createStrategyRow({id: 5}));
    expect(mockStrategy.restoreState).not.toHaveBeenCalled();

    await monitor.subscribeToStrategy(createStrategyRow({id: 6, state: '{"position":"long"}'}));
    expect(mockStrategy.restoreState).toHaveBeenCalledExactlyOnceWith({position: 'long'});
  });

  it('lets go of its account once the last strategy on the runtime is removed', async () => {
    stubCandleRuns();
    const close = vi.spyOn(AccountLedger.prototype, 'stop');
    onTestFinished(() => close.mockRestore());
    const monitor = new StrategyMonitor(new PlatformDispatcher(new Map()));
    await monitor.subscribeToStrategy(createStrategyRow({id: 5}));
    await monitor.subscribeToStrategy(createStrategyRow({id: 6, pair: 'ETH,USD'}));

    await monitor.unsubscribeFromStrategy(5);
    expect(close, 'another strategy still runs on the account').not.toHaveBeenCalled();
    await monitor.unsubscribeFromStrategy(6);

    expect(close, 'the last strategy is gone, so the account is let go of').toHaveBeenCalledTimes(1);
    await monitor.stop();
  });

  it('tells the user about a fill of its order', async () => {
    const {runtimes} = stubCandleRuns();
    const dispatcher = new PlatformDispatcher(new Map());
    const sendToAccount = vi.spyOn(dispatcher, 'sendToAccount').mockResolvedValue(true);
    const monitor = new StrategyMonitor(dispatcher);
    const row = createStrategyRow({id: 5});
    mockStrategyModel.findByPk.mockReturnValue(row);
    await monitor.subscribeToStrategy(row);
    const [runtime] = runtimes;
    expectDefined(runtime);

    const fill: Fill = {
      created_at: '2026-12-04T15:00:00.000Z',
      fee: '0',
      feeAsset: 'USD',
      order_id: 'order-1',
      pair: new RealTradingPair('BTC', 'USD'),
      position: OrderPosition.LONG,
      price: '100',
      side: OrderSide.BUY,
      size: '1',
    };
    runtime.emit('fill', '5', fill);

    await vi.waitFor(() => expect(sendToAccount).toHaveBeenCalledWith(7, expect.stringContaining('Order Filled!')));
    await monitor.stop();
  });

  it('forgets the strategy and lets go of its account once the strategy says it is done', async () => {
    const {stop} = stubCandleRuns();
    const remove = vi.spyOn(AccountRuntime.prototype, 'remove').mockResolvedValue(undefined);
    onTestFinished(() => remove.mockRestore());
    const dispatcher = new PlatformDispatcher(new Map());
    vi.spyOn(dispatcher, 'sendToAccount').mockResolvedValue(true);
    const monitor = new StrategyMonitor(dispatcher);
    await monitor.subscribeToStrategy(createStrategyRow({id: 5}));

    await mockStrategy.onFinish?.();

    await vi.waitFor(() => expect(mockStrategyModel.destroy).toHaveBeenCalledWith(5));
    expect(stop, 'its orders are taken off the book').toHaveBeenCalledWith({cancelOpenOrders: true});
    expect(remove, 'its pair is free for a strategy added later').toHaveBeenCalledWith('5');
  });

  it('keeps the row of a finished strategy whose orders could not be cancelled, to be removed again', async () => {
    const {stop} = stubCandleRuns();
    stop.mockRejectedValueOnce(new Error('still being cancelled'));
    const monitor = new StrategyMonitor(new PlatformDispatcher(new Map()));
    await monitor.subscribeToStrategy(createStrategyRow({id: 5}));

    await mockStrategy.onFinish?.();

    await vi.waitFor(() =>
      expect(logger.error).toHaveBeenCalledWith(expect.anything(), 'Error auto-removing finished strategy')
    );
    expect(mockStrategyModel.destroy).not.toHaveBeenCalled();
    await monitor.stop();
  });

  it('waits for a run stopped from inside its own turn before it removes the row', async () => {
    stubCandleRuns();
    const stopped = Promise.withResolvers<void>();
    const wait = vi.spyOn(AccountRuntime.prototype, 'stopped').mockReturnValue(stopped.promise);
    onTestFinished(() => wait.mockRestore());
    const monitor = new StrategyMonitor(new PlatformDispatcher(new Map()));
    await monitor.subscribeToStrategy(createStrategyRow({id: 5}));

    await mockStrategy.onFinish?.();
    await new Promise(resolve => setTimeout(resolve, 0));
    const early = mockStrategyModel.destroy.mock.calls.length;
    stopped.resolve();

    expect(early, 'its cancel has not landed yet').toBe(0);
    await vi.waitFor(() => expect(mockStrategyModel.destroy).toHaveBeenCalledWith(5));
  });

  it('is removed when it says it is done while it still starts', async () => {
    const {addOnCandles} = stubCandleRuns();
    const run = Promise.withResolvers<(options?: {cancelOpenOrders: boolean}) => Promise<void>>();
    addOnCandles.mockReturnValueOnce(run.promise);
    const monitor = new StrategyMonitor(new PlatformDispatcher(new Map()));
    const starting = monitor.subscribeToStrategy(createStrategyRow({id: 5}));
    await vi.waitFor(() => expect(addOnCandles).toHaveBeenCalled());

    await mockStrategy.onFinish?.();
    const stop = vi.fn<(options?: {cancelOpenOrders: boolean}) => Promise<void>>().mockResolvedValue(undefined);
    run.resolve(stop);
    await starting;

    await vi.waitFor(() => expect(mockStrategyModel.destroy).toHaveBeenCalledWith(5));
    expect(stop).toHaveBeenCalledWith({cancelOpenOrders: true});
  });

  it('keeps its account open while a strategy on it still starts', async () => {
    const {addOnCandles} = stubCandleRuns();
    const close = vi.spyOn(AccountLedger.prototype, 'stop');
    onTestFinished(() => close.mockRestore());
    const monitor = new StrategyMonitor(new PlatformDispatcher(new Map()));
    await monitor.subscribeToStrategy(createStrategyRow({id: 5}));
    const run = Promise.withResolvers<(options?: {cancelOpenOrders: boolean}) => Promise<void>>();
    addOnCandles.mockReturnValueOnce(run.promise);
    const starting = monitor.subscribeToStrategy(createStrategyRow({id: 6}));
    await vi.waitFor(() => expect(addOnCandles).toHaveBeenCalledTimes(2));

    await monitor.unsubscribeFromStrategy(5);
    run.resolve(vi.fn<(options?: {cancelOpenOrders: boolean}) => Promise<void>>().mockResolvedValue(undefined));
    await starting;

    expect(close, 'strategy 6 is about to run on it').not.toHaveBeenCalled();
    await monitor.stop();
  });

  it('forgets what it owned when it is removed for good', async () => {
    stubCandleRuns();
    const remove = vi.spyOn(AccountRuntime.prototype, 'remove');
    onTestFinished(() => remove.mockRestore());
    const monitor = new StrategyMonitor(new PlatformDispatcher(new Map()));
    await monitor.subscribeToStrategy(createStrategyRow({id: 5}));

    await monitor.unsubscribeFromStrategy(5);

    expect(remove, 'a new strategy on its pair can claim it').toHaveBeenCalledWith('5');
  });

  it('stays removable while its orders are still being cancelled', async () => {
    const {stop} = stubCandleRuns();
    stop.mockRejectedValueOnce(new Error('still being cancelled'));
    const monitor = new StrategyMonitor(new PlatformDispatcher(new Map()));
    await monitor.subscribeToStrategy(createStrategyRow({id: 5}));

    await expect(monitor.unsubscribeFromStrategy(5)).rejects.toThrow('still being cancelled');
    await monitor.unsubscribeFromStrategy(5);

    expect(stop, 'asked again').toHaveBeenCalledTimes(2);
  });

  it('lets go of its account when the only strategy on it fails to start', async () => {
    const {addOnCandles} = stubCandleRuns();
    addOnCandles.mockRejectedValueOnce(new Error('no history'));
    const close = vi.spyOn(AccountLedger.prototype, 'stop');
    onTestFinished(() => close.mockRestore());
    const monitor = new StrategyMonitor(new PlatformDispatcher(new Map()));

    await expect(monitor.subscribeToStrategy(createStrategyRow({id: 5}))).rejects.toThrow('no history');

    expect(close).toHaveBeenCalledTimes(1);
  });

  it('clears a strategy that is not running before it is removed', async () => {
    stubCandleRuns();
    const clear = vi.spyOn(AccountRuntime.prototype, 'clear').mockResolvedValue(undefined);
    onTestFinished(() => clear.mockRestore());
    const close = vi.spyOn(AccountLedger.prototype, 'stop');
    onTestFinished(() => close.mockRestore());
    mockStrategyModel.findByPk.mockReturnValue(createStrategyRow({id: 5}));
    const monitor = new StrategyMonitor(new PlatformDispatcher(new Map()));

    await monitor.unsubscribeFromStrategy(5);

    expect(clear, 'its orders come off its pair').toHaveBeenCalledWith('5', expect.anything());
    expect(close, 'and its account is let go again').toHaveBeenCalledTimes(1);
  });

  it('clears a strategy that is not running under the name it ran by, where its orders were journaled', async () => {
    stubCandleRuns();
    const clear = vi.spyOn(AccountRuntime.prototype, 'clear').mockResolvedValue(undefined);
    onTestFinished(() => clear.mockRestore());
    const {getBrokerClient} = await import('@typedtrader/exchange');
    const symbol = {base: 'META', counter: 'USD'};
    vi.mocked(getBrokerClient).mockReturnValueOnce({
      toSymbolPair: async () => symbol,
    } as unknown as ReturnType<typeof getBrokerClient>);
    mockStrategyModel.findByPk.mockReturnValue(createStrategyRow({id: 5, pair: 'FB_US_EQ,USD'}));
    const monitor = new StrategyMonitor(new PlatformDispatcher(new Map()));

    await monitor.unsubscribeFromStrategy(5);

    expect(clear).toHaveBeenCalledWith('5', symbol);
  });

  it('keeps a strategy that is not running while its orders are still being cancelled', async () => {
    stubCandleRuns();
    const clear = vi.spyOn(AccountRuntime.prototype, 'clear').mockRejectedValue(new Error('still being cancelled'));
    onTestFinished(() => clear.mockRestore());
    mockStrategyModel.findByPk.mockReturnValue(createStrategyRow({id: 5}));
    const monitor = new StrategyMonitor(new PlatformDispatcher(new Map()));

    await expect(monitor.unsubscribeFromStrategy(5)).rejects.toThrow(/still being cancelled/);
  });

  it('leaves an account strategy that is not running alone when it is removed', async () => {
    const clear = vi.spyOn(AccountRuntime.prototype, 'clear');
    onTestFinished(() => clear.mockRestore());
    mockStrategyModel.findByPk.mockReturnValue(
      createStrategyRow({id: 9, pair: '*', strategyName: '@typedtrader/strategy-momentum-portfolio'})
    );
    const monitor = new StrategyMonitor(new PlatformDispatcher(new Map()));

    await monitor.unsubscribeFromStrategy(9);

    expect(clear).not.toHaveBeenCalled();
  });

  it('keeps a strategy stopped on a refused order until its run has stopped for good', async () => {
    const {runtimes, stop} = stubCandleRuns();
    const stopped = Promise.withResolvers<void>();
    const wait = vi.spyOn(AccountRuntime.prototype, 'stopped').mockReturnValue(stopped.promise);
    onTestFinished(() => wait.mockRestore());
    const dispatcher = new PlatformDispatcher(new Map());
    vi.spyOn(dispatcher, 'sendToAccount').mockResolvedValue(true);
    const monitor = new StrategyMonitor(dispatcher);
    const row = createStrategyRow({id: 5});
    mockStrategyModel.findByPk.mockReturnValue(row);
    await monitor.subscribeToStrategy(row);
    const [runtime] = runtimes;
    expectDefined(runtime);

    runtime.emit('refused', '5', new Error('not tradable'));
    runtime.emit('refused', '5', new Error('not tradable again'));
    await vi.waitFor(() => expect(stop).toHaveBeenCalledTimes(1));
    await monitor.unsubscribeFromStrategy(5);

    expect(stop, 'still there to be stopped again').toHaveBeenCalledTimes(2);
    stopped.resolve();
  });

  it('tells the user about the refusal even when its cancel did not land, and keeps it to retry', async () => {
    const {runtimes, stop} = stubCandleRuns();
    const wait = vi
      .spyOn(AccountRuntime.prototype, 'stopped')
      .mockRejectedValueOnce(new Error('still being cancelled'));
    onTestFinished(() => wait.mockRestore());
    const dispatcher = new PlatformDispatcher(new Map());
    const sendToAccount = vi.spyOn(dispatcher, 'sendToAccount').mockResolvedValue(true);
    const monitor = new StrategyMonitor(dispatcher);
    const row = createStrategyRow({id: 5});
    mockStrategyModel.findByPk.mockReturnValue(row);
    await monitor.subscribeToStrategy(row);
    const [runtime] = runtimes;
    expectDefined(runtime);

    runtime.emit('refused', '5', new Error('not tradable'));

    await vi.waitFor(() => expect(sendToAccount).toHaveBeenCalledWith(7, expect.stringContaining('not tradable')));
    expect(sendToAccount, 'it may still have an order live').toHaveBeenCalledWith(
      7,
      expect.stringMatching(/could not be confirmed cancelled[\s\S]*\/strategyRemove 5/)
    );
    expect(sendToAccount, 'starting it would trade beside that order').not.toHaveBeenCalledWith(
      7,
      expect.stringContaining('/strategyStart')
    );
    expect(monitor.statusOf(5), 'it decides nothing any more').toBe('stuck');
    await monitor.unsubscribeFromStrategy(5);
    expect(stop, 'still there to be removed').toHaveBeenCalledTimes(2);
  });

  it('waits for a strategy still starting before it removes it, so it cannot trade without a row', async () => {
    const {addOnCandles} = stubCandleRuns();
    const run = Promise.withResolvers<(options?: {cancelOpenOrders: boolean}) => Promise<void>>();
    addOnCandles.mockReturnValueOnce(run.promise);
    const monitor = new StrategyMonitor(new PlatformDispatcher(new Map()));
    const starting = monitor.subscribeToStrategy(createStrategyRow({id: 5}));
    await vi.waitFor(() => expect(addOnCandles).toHaveBeenCalled());

    const removing = monitor.unsubscribeFromStrategy(5);
    const stop = vi.fn<(options?: {cancelOpenOrders: boolean}) => Promise<void>>().mockResolvedValue(undefined);
    run.resolve(stop);
    await starting;
    await removing;

    expect(stop, 'the run that started is stopped').toHaveBeenCalledWith({cancelOpenOrders: true});
  });

  it('restarts a strategy still starting when its account changes, on the new keys', async () => {
    const {addOnCandles, stop} = stubCandleRuns();
    const run = Promise.withResolvers<(options?: {cancelOpenOrders: boolean}) => Promise<void>>();
    addOnCandles.mockReturnValueOnce(run.promise);
    const monitor = new StrategyMonitor(new PlatformDispatcher(new Map()));
    const row = createStrategyRow({id: 5});
    const starting = monitor.subscribeToStrategy(row);
    await vi.waitFor(() => expect(addOnCandles).toHaveBeenCalled());
    mockStrategyModel.findByAccountIds.mockReturnValue([row]);
    mockStrategyModel.findByPk.mockReturnValue(row);

    const restarting = monitor.restartForAccount(7);
    run.resolve(stop);
    await starting;
    await restarting;

    expect(stop, 'the old run is stopped').toHaveBeenCalledWith({cancelOpenOrders: false});
    expect(addOnCandles, 'and started again').toHaveBeenCalledTimes(2);
    await monitor.stop();
  });

  it('does not start again, in a restart of its account, a strategy that is being removed', async () => {
    const {addOnCandles, stop} = stubCandleRuns();
    const monitor = new StrategyMonitor(new PlatformDispatcher(new Map()));
    const row = createStrategyRow({id: 5});
    await monitor.subscribeToStrategy(row);
    const removal = Promise.withResolvers<void>();
    stop.mockImplementationOnce(() => removal.promise);
    mockStrategyModel.findByAccountIds.mockReturnValue([row]);
    mockStrategyModel.findByPk.mockReturnValue(row);

    const removing = monitor.unsubscribeFromStrategy(5);
    const restarting = monitor.restartForAccount(7);
    removal.resolve();
    await Promise.allSettled([removing, restarting]);

    expect(addOnCandles, 'started once, not again by the restart').toHaveBeenCalledTimes(1);
    await monitor.stop();
  });

  it('tells whoever added a strategy that it could not start', async () => {
    const {addOnCandles} = stubCandleRuns();
    addOnCandles.mockRejectedValueOnce(new Error('orders it did not place'));
    const dispatcher = new PlatformDispatcher(new Map());
    const sendToAccount = vi.spyOn(dispatcher, 'sendToAccount').mockResolvedValue(true);
    const monitor = new StrategyMonitor(dispatcher);

    await expect(monitor.subscribeToStrategy(createStrategyRow({id: 5}))).rejects.toThrow('orders it did not place');

    expect(sendToAccount).toHaveBeenCalledWith(
      7,
      expect.stringMatching(/could not start[\s\S]*orders it did not place/)
    );
  });

  it('starts a strategy added while its account restarts on the runtime built from the new keys', async () => {
    const {addOnCandles, runtimes, stop} = stubCandleRuns();
    const monitor = new StrategyMonitor(new PlatformDispatcher(new Map()));
    const row = createStrategyRow({id: 5});
    await monitor.subscribeToStrategy(row);
    const stopping = Promise.withResolvers<void>();
    stop.mockImplementationOnce(() => stopping.promise);
    mockStrategyModel.findByAccountIds.mockReturnValue([row]);
    mockStrategyModel.findByPk.mockImplementation(id => createStrategyRow({id}));

    const restarting = monitor.restartForAccount(7);
    const adding = monitor.subscribeToStrategy(createStrategyRow({id: 6}));
    await new Promise(resolve => setTimeout(resolve, 0));
    const addedDuringRestart = addOnCandles.mock.calls.length;
    stopping.resolve();
    await restarting;
    await adding;

    expect(addedDuringRestart, 'it waits for the restart').toBe(1);
    expect(runtimes[2], 'it joins the restarted runtime').toBe(runtimes[1]);
    expect(runtimes[1], 'which is a new one').not.toBe(runtimes[0]);
    await monitor.stop();
  });

  it('does not start again, in a restart of its account, a strategy that is finishing', async () => {
    const {addOnCandles, stop} = stubCandleRuns();
    const monitor = new StrategyMonitor(new PlatformDispatcher(new Map()));
    const row = createStrategyRow({id: 5});
    await monitor.subscribeToStrategy(row);
    const finishing = Promise.withResolvers<void>();
    stop.mockImplementationOnce(() => finishing.promise);
    mockStrategyModel.findByAccountIds.mockReturnValue([row]);
    mockStrategyModel.findByPk.mockReturnValue(row);

    await mockStrategy.onFinish?.();
    await vi.waitFor(() => expect(stop).toHaveBeenCalledWith({cancelOpenOrders: true}));
    const restarting = monitor.restartForAccount(7);
    finishing.resolve();
    await restarting;

    expect(addOnCandles, 'started once, not again by the restart').toHaveBeenCalledTimes(1);
    await monitor.stop();
  });

  it('does not start a strategy that was removed while it waited for its account to restart', async () => {
    const {addOnCandles, stop} = stubCandleRuns();
    const monitor = new StrategyMonitor(new PlatformDispatcher(new Map()));
    const row = createStrategyRow({id: 5});
    await monitor.subscribeToStrategy(row);
    const stopping = Promise.withResolvers<void>();
    stop.mockImplementationOnce(() => stopping.promise);
    mockStrategyModel.findByAccountIds.mockReturnValue([row]);
    mockStrategyModel.findByPk.mockImplementation(id => (id === 5 ? row : undefined));

    const restarting = monitor.restartForAccount(7);
    const adding = monitor.subscribeToStrategy(createStrategyRow({id: 6}));
    stopping.resolve();
    await restarting;
    await adding;

    expect(
      addOnCandles.mock.calls.map(([, run]) => run.id),
      'strategy 6 has no row any more, so only 5 runs again'
    ).toEqual(['5', '5']);
    await monitor.stop();
  });

  it('stops a candle strategy whose order was refused for good, keeping its row', async () => {
    const {runtimes, stop} = stubCandleRuns();
    const dispatcher = new PlatformDispatcher(new Map());
    const sendToAccount = vi.spyOn(dispatcher, 'sendToAccount').mockResolvedValue(true);
    const monitor = new StrategyMonitor(dispatcher);
    const row = createStrategyRow({id: 5});
    mockStrategyModel.findByPk.mockReturnValue(row);
    await monitor.subscribeToStrategy(row);
    const [runtime] = runtimes;
    expectDefined(runtime);

    runtime.emit('refused', '5', new Error('not tradable'));

    await vi.waitFor(() => expect(sendToAccount).toHaveBeenCalledWith(7, expect.stringContaining('not tradable')));
    expect(stop).toHaveBeenCalledWith({cancelOpenOrders: true});
    expect(mockStrategyModel.destroy).not.toHaveBeenCalled();
  });
});

describe('StrategyMonitor.start', {concurrent: false}, () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAccountModel.findByPk.mockReturnValue({
      apiKey: 'key',
      apiSecret: 'secret',
      exchange: 'alpaca',
      id: 7,
      isPaper: true,
      userId: 'telegram:42',
    });
  });

  it('does not announce a strategy skipped because its account is being removed', async () => {
    mockStrategyModel.findAllOrderedById.mockReturnValue([createStrategyRow()]);
    const dispatcher = new PlatformDispatcher(new Map());
    const send = vi.spyOn(dispatcher, 'sendToAccount').mockResolvedValue(true);
    const monitor = new StrategyMonitor(dispatcher, new Set([7]));

    await monitor.start();

    expect(send).not.toHaveBeenCalled();
  });

  it('tells the user why a strategy could not start', async () => {
    const {addOnCandles} = stubCandleRuns();
    addOnCandles.mockRejectedValueOnce(new Error('BTC/USD has open orders strategy "5" did not place (o1).'));
    mockStrategyModel.findAllOrderedById.mockReturnValue([createStrategyRow({id: 5})]);
    const dispatcher = new PlatformDispatcher(new Map());
    const sendToAccount = vi.spyOn(dispatcher, 'sendToAccount').mockResolvedValue(true);
    const monitor = new StrategyMonitor(dispatcher);

    await monitor.start();

    expect(sendToAccount).toHaveBeenCalledWith(7, expect.stringMatching(/could not start[\s\S]*did not place/));
    expect(monitor.statusOf(5), 'its row alone would look like one that trades').toBe('stopped');
  });
});

describe('StrategyMonitor account strategies', {concurrent: false}, () => {
  it('runs a strategy that trades many instruments on its account, not as a pair strategy', async () => {
    mockAccountModel.findByPk.mockReturnValue({
      apiKey: 'key',
      apiSecret: 'secret',
      exchange: 'Alpaca',
      id: 7,
      isPaper: true,
      userId: 'telegram:42',
    });
    const monitor = new StrategyMonitor(new PlatformDispatcher(new Map()));

    await monitor.subscribeToStrategy(
      createStrategyRow({config: '{}', id: 99, pair: '*', strategyName: '@typedtrader/strategy-momentum-portfolio'})
    );

    expect(
      vi.mocked(createStrategyMock),
      'an account strategy is not built as a single-pair strategy'
    ).not.toHaveBeenCalledWith('@typedtrader/strategy-momentum-portfolio', expect.anything());
    // The stand-in broker can read nothing, so the first decision fails, and is reported rather than thrown.
    await vi.waitFor(() =>
      expect(logger.error).toHaveBeenCalledWith(expect.objectContaining({strategyId: '99'}), STRATEGY_ERROR_LOG_MESSAGE)
    );
    await expect(monitor.unsubscribeFromStrategy(99)).resolves.toBeUndefined();
    await monitor.stop();
  });

  it('runs a pair strategy and an account strategy on the same account, through one runtime', async () => {
    const {runtimes} = stubCandleRuns();
    mockAccountModel.findByPk.mockReturnValue({
      apiKey: 'key',
      apiSecret: 'secret',
      exchange: 'Alpaca',
      id: 7,
      isPaper: true,
      userId: 'telegram:42',
    });
    const monitor = new StrategyMonitor(new PlatformDispatcher(new Map()));
    await monitor.subscribeToStrategy(createStrategyRow({id: 200}));
    const add = vi.spyOn(AccountRuntime.prototype, 'add');
    onTestFinished(() => add.mockRestore());

    await monitor.subscribeToStrategy(
      createStrategyRow({config: '{}', id: 201, pair: '*', strategyName: '@typedtrader/strategy-momentum-portfolio'})
    );

    expect(add.mock.contexts, 'the portfolio joins the runtime the pair strategy runs on').toEqual(runtimes);

    const close = vi.spyOn(AccountLedger.prototype, 'stop');
    onTestFinished(() => close.mockRestore());
    await monitor.unsubscribeFromStrategy(201);
    expect(close, 'the pair strategy still runs on the account').not.toHaveBeenCalled();
    await monitor.stop();
  });
});
