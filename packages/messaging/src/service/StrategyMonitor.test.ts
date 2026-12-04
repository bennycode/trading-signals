import {describe, it, expect, vi, beforeEach} from 'vitest';
import {OrderSide} from '@typedtrader/exchange';
import {OrderSizeBelowMinimumError} from 'trading-strategies';
import {logger} from '../logger.js';
import type {getBrokerClient, TradingPair} from '@typedtrader/exchange';
import type {Mock} from 'vitest';
import type {createStrategy, Strategy as TradingStrategy, StrategyTrigger, TradingSession} from 'trading-strategies';
import type {MessagingPlatform} from '../platform/MessagingPlatform.js';
import type {Account} from '../database/models/Account.js';
import type {Strategy, StrategyAttributes} from '../database/models/Strategy.js';

/** The parts of a real strategy the monitor touches, annotated so a test can swap the trigger. */
type StrategyMock = {
  config: Record<string, unknown>;
  onFinish: (() => void) | undefined;
  onMessage: ((text: string) => void) | undefined;
  onSave: (() => void) | undefined;
  onTrigger: Mock<TradingStrategy['onTrigger']>;
  restoreState: Mock<TradingStrategy['restoreState']>;
  state: Record<string, unknown> | null;
  trigger: StrategyTrigger;
};

const {mockAccountModel, mockSession, mockStrategy, mockStrategyModel, TradingSessionMock} = vi.hoisted(() => {
  const strategy: StrategyMock = {
    config: {threshold: 10},
    onFinish: undefined,
    onMessage: undefined,
    onSave: undefined,
    onTrigger: vi.fn<TradingStrategy['onTrigger']>(),
    restoreState: vi.fn<TradingStrategy['restoreState']>(),
    state: {position: 'long'},
    trigger: {kind: 'candle'},
  };
  const session = {
    on: vi.fn<(event: string, listener: (error: Error) => void) => void>(),
    start: vi.fn(),
    stop: vi.fn(),
  };
  return {
    mockAccountModel: {findByPk: vi.fn()},
    mockSession: session,
    mockStrategy: strategy,
    mockStrategyModel: {
      destroy: vi.fn(),
      findAllOrderedById: vi.fn(() => []),
      findByAccountIds: vi.fn(),
      findByPk: vi.fn(),
      updateConfig: vi.fn(),
      updateState: vi.fn(),
    },
    /*
     * Must stay a regular function: the code under test calls `new TradingSession(...)`,
     * and arrow functions are not constructable.
     */
    // eslint-disable-next-line prefer-arrow-callback
    TradingSessionMock: vi.fn(function () {
      return session;
    }),
  };
});

vi.mock(import('@typedtrader/exchange'), async importActual => {
  const actual = await importActual();
  return {
    ...actual,
    getBrokerClient: vi.fn(() => ({})) as unknown as typeof getBrokerClient,
    TradingPair: {fromString: vi.fn(() => ({base: 'BTC', counter: 'USD'}))} as unknown as typeof TradingPair,
  };
});

vi.mock(import('trading-strategies'), async importActual => {
  const actual = await importActual();
  return {
    ...actual,
    createStrategy: vi.fn(() => mockStrategy) as unknown as typeof createStrategy,
    TradingSession: TradingSessionMock as unknown as typeof TradingSession,
  };
});

vi.mock(import('../logger.js'), () => ({
  logger: {debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn()} as unknown as typeof logger,
}));

/** A real database in memory, so account strategies keep their owners and journal as in production. */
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

vi.mock(import('../database/models/Account.js'), () => ({
  Account: mockAccountModel as unknown as typeof Account,
}));

vi.mock(import('../database/models/Strategy.js'), () => ({
  Strategy: mockStrategyModel as unknown as typeof Strategy,
}));

const {formatStrategyMessage, STRATEGY_ERROR_LOG_MESSAGE, StrategyMonitor} = await import('./StrategyMonitor.js');
const {createStrategy: createStrategyMock} = await import('trading-strategies');
const {PlatformDispatcher} = await import('./PlatformDispatcher.js');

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

describe('StrategyMonitor.restartForAccount', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockStrategy.state = {position: 'long'};
    mockStrategy.config = {threshold: 10};
    mockStrategy.trigger = {kind: 'candle'};
    mockAccountModel.findByPk.mockReturnValue({
      apiKey: 'key',
      apiSecret: 'secret',
      exchange: 'alpaca',
      isPaper: true,
      userId: 'telegram:42',
    });
  });

  it('persists state, stops without cancelling orders, and re-subscribes an active session', async () => {
    const monitor = new StrategyMonitor(new PlatformDispatcher(new Map()));
    const row = createStrategyRow();
    await monitor.subscribeToStrategy(row);
    expect(TradingSessionMock).toHaveBeenCalledTimes(1);

    const freshRow = createStrategyRow({state: '{"position":"short"}'});
    mockStrategyModel.findByAccountIds.mockReturnValue([row]);
    mockStrategyModel.findByPk.mockReturnValue(freshRow);

    await monitor.restartForAccount(7);

    expect(mockStrategyModel.updateState).toHaveBeenCalledWith(1, JSON.stringify({position: 'long'}));
    expect(mockSession.stop).toHaveBeenCalledWith({cancelOpenOrders: false});
    expect(mockStrategyModel.findByPk).toHaveBeenCalledWith(1);
    // Re-subscribe builds a second TradingSession from the freshly loaded row.
    expect(TradingSessionMock).toHaveBeenCalledTimes(2);
  });

  it('skips rows that have no active session', async () => {
    const monitor = new StrategyMonitor(new PlatformDispatcher(new Map()));
    mockStrategyModel.findByAccountIds.mockReturnValue([createStrategyRow({id: 99})]);

    await monitor.restartForAccount(7);

    expect(mockSession.stop).not.toHaveBeenCalled();
    expect(mockStrategyModel.findByPk).not.toHaveBeenCalled();
    expect(mockStrategyModel.updateState).not.toHaveBeenCalled();
  });
});

describe('StrategyMonitor session error handling', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockStrategy.trigger = {kind: 'candle'};
    mockAccountModel.findByPk.mockReturnValue({
      apiKey: 'key',
      apiSecret: 'secret',
      exchange: 'alpaca',
      isPaper: true,
      userId: 'telegram:42',
    });
  });

  function getSessionErrorHandler(): (error: Error) => void {
    const call = mockSession.on.mock.calls.find(args => args[0] === 'error');
    expectDefined(call);
    return call[1];
  }

  it('stops the strategy, cancels open orders, and alerts the user', async () => {
    const dispatcher = new PlatformDispatcher(new Map());
    const sendToAccount = vi.spyOn(dispatcher, 'sendToAccount').mockResolvedValue(true);
    const monitor = new StrategyMonitor(dispatcher);
    await monitor.subscribeToStrategy(createStrategyRow());

    const error = new OrderSizeBelowMinimumError({
      amountIn: 'base',
      minimumSize: '0.000000001',
      side: OrderSide.SELL,
      size: '0',
    });
    getSessionErrorHandler()(error);

    await vi.waitFor(() => expect(sendToAccount).toHaveBeenCalledTimes(1));
    expect(mockSession.stop).toHaveBeenCalledWith({cancelOpenOrders: true});
    expect(
      mockStrategyModel.destroy,
      'The persisted row is kept so the user can fix the cause and restart'
    ).not.toHaveBeenCalled();
    expect(
      logger.error,
      'The user is alerted on their account, and the typed error is forwarded intact'
    ).toHaveBeenCalledWith(expect.objectContaining({err: error}), STRATEGY_ERROR_LOG_MESSAGE);
  });

  it('tears the session down only once when the error repeats', async () => {
    const dispatcher = new PlatformDispatcher(new Map());
    const sendToAccount = vi.spyOn(dispatcher, 'sendToAccount').mockResolvedValue(true);
    const monitor = new StrategyMonitor(dispatcher);
    await monitor.subscribeToStrategy(createStrategyRow());

    const onError = getSessionErrorHandler();
    onError(new Error('boom'));
    onError(new Error('boom again'));

    await vi.waitFor(() => expect(sendToAccount).toHaveBeenCalledTimes(1));
    expect(mockSession.stop).toHaveBeenCalledTimes(1);
  });
});

describe('StrategyMonitor interval-driven strategies', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockStrategy.trigger = {intervalMs: 60_000, kind: 'interval'};
    mockAccountModel.findByPk.mockReturnValue({
      apiKey: 'key',
      apiSecret: 'secret',
      exchange: 'Alpaca',
      isPaper: true,
      userId: 'telegram:42',
    });
  });

  it('runs the strategy on a clock instead of subscribing to a pair', async () => {
    const monitor = new StrategyMonitor(new PlatformDispatcher(new Map()));

    await monitor.subscribeToStrategy(createStrategyRow({strategyName: '@typedtrader/strategy-interval-test'}));

    await vi.waitFor(() => expect(mockStrategy.onTrigger).toHaveBeenCalledTimes(1));
    expect(
      TradingSessionMock,
      'a portfolio strategy has no pair, so no candle session should be opened for it'
    ).not.toHaveBeenCalled();
    const context = mockStrategy.onTrigger.mock.calls[0]?.[0];
    expectDefined(context);
    expect(context.api, 'an Alpaca account gets the raw client for the endpoints the broker lacks').toBeDefined();

    await monitor.unsubscribeFromStrategy(1);
  });

  it('forwards the strategy messages to the user and stops forwarding once unsubscribed', async () => {
    const dispatcher = new PlatformDispatcher(new Map());
    const sendToAccount = vi.spyOn(dispatcher, 'sendToAccount').mockResolvedValue(true);
    const monitor = new StrategyMonitor(dispatcher);

    await monitor.subscribeToStrategy(createStrategyRow());
    await vi.waitFor(() => expect(mockStrategy.onTrigger).toHaveBeenCalled());

    mockStrategy.onMessage?.('rebalance planned');
    await vi.waitFor(() => expect(sendToAccount).toHaveBeenCalledTimes(1));

    await monitor.unsubscribeFromStrategy(1);
    expect(
      mockStrategy.onMessage,
      'a stopped strategy must not keep reaching the user through the relay'
    ).toBeUndefined();
  });

  it('stops ticking after an unsubscribe', async () => {
    vi.useFakeTimers();
    try {
      const monitor = new StrategyMonitor(new PlatformDispatcher(new Map()));
      await monitor.subscribeToStrategy(createStrategyRow());

      await vi.advanceTimersByTimeAsync(0);
      expect(mockStrategy.onTrigger).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(60_000);
      expect(mockStrategy.onTrigger, 'the clock keeps running while the strategy is active').toHaveBeenCalledTimes(2);

      await monitor.unsubscribeFromStrategy(1);
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      expect(mockStrategy.onTrigger, 'no tick may fire after the strategy was stopped').toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('StrategyMonitor account strategies', () => {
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

  it('does not let a pair strategy and an account strategy share an account', async () => {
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

    await expect(
      monitor.subscribeToStrategy(
        createStrategyRow({config: '{}', id: 201, pair: '*', strategyName: '@typedtrader/strategy-momentum-portfolio'})
      ),
      'a pair strategy would cancel the portfolio floor on its pair when it stops'
    ).rejects.toThrow(/cannot share an account/);
    await monitor.stop();
  });
});
