import {EventEmitter} from 'node:events';
import {describe, it, expect, vi, beforeEach} from 'vitest';
import type {getBrokerClient, IbkrBroker, TradingPair} from '@typedtrader/exchange';
import type {MessagingPlatform} from '../platform/MessagingPlatform.js';
import type {Account} from '../database/models/Account.js';
import type {Watch, WatchAttributes} from '../database/models/Watch.js';

const mockExchange = Object.assign(new EventEmitter(), {
  unwatchCandles: vi.fn<(topic: string) => void>(),
  watchCandles: vi.fn<() => Promise<string>>(),
});

const {mockAccountModel, mockWatchModel} = vi.hoisted(() => ({
  mockAccountModel: {findByPk: vi.fn()},
  mockWatchModel: {
    destroy: vi.fn(),
    findAllOrderedById: vi.fn((): WatchAttributes[] => []),
    findByAccountIds: vi.fn(),
    findByPk: vi.fn(),
  },
}));

vi.mock(import('@typedtrader/exchange'), () => ({
  getBrokerClient: vi.fn(() => mockExchange) as unknown as typeof getBrokerClient,
  IbkrBroker: {NAME: 'InteractiveBrokers'} as unknown as typeof IbkrBroker,
  TradingPair: {fromString: vi.fn(() => ({base: 'BTC', counter: 'USD'}))} as unknown as typeof TradingPair,
}));

vi.mock(import('../database/models/Account.js'), () => ({
  Account: mockAccountModel as unknown as typeof Account,
}));

vi.mock(import('../database/models/Watch.js'), () => ({
  Watch: mockWatchModel as unknown as typeof Watch,
}));

const {WatchMonitor} = await import('./WatchMonitor.js');
const {PlatformDispatcher} = await import('./PlatformDispatcher.js');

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

function createWatchRow(overrides: Partial<WatchAttributes> = {}): WatchAttributes {
  return {
    accountId: 7,
    alertPrice: '50000',
    baselinePrice: '49000',
    createdAt: '2026-05-14T00:00:00.000Z',
    id: 1,
    intervalMs: 60_000,
    pair: 'BTC,USD',
    thresholdDirection: 'up',
    thresholdType: 'percent',
    thresholdValue: '2',
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockExchange.removeAllListeners();
  mockExchange.watchCandles.mockResolvedValue('topic-1');
  mockAccountModel.findByPk.mockReturnValue({
    apiKey: 'key',
    apiSecret: 'secret',
    exchange: 'alpaca',
    isPaper: true,
    userId: 'telegram:42',
  });
});

it('does not send an alert to a different platform for an unknown user prefix', async () => {
  const telegram = createMockPlatform();
  const dispatcher = new PlatformDispatcher(new Map([['telegram', telegram]]));
  expect(await dispatcher.sendToUser('discord:someuser', 'Price alert')).toBe(false);
  expect(telegram.sendMessage).not.toHaveBeenCalled();
});

describe('WatchMonitor.stopForAccount', () => {
  it('detaches watches for one account and keeps sending alerts for another', async () => {
    const telegram = createMockPlatform();
    const monitor = new WatchMonitor(new PlatformDispatcher(new Map([['telegram', telegram]])));
    mockExchange.watchCandles
      .mockResolvedValueOnce('first')
      .mockResolvedValueOnce('other')
      .mockResolvedValueOnce('last');
    await monitor.subscribeToWatch(createWatchRow());
    await monitor.subscribeToWatch(createWatchRow({accountId: 8, id: 2}));
    await monitor.subscribeToWatch(createWatchRow({id: 3}));

    monitor.stopForAccount(7);
    monitor.stopForAccount(7);

    expect(mockExchange.unwatchCandles.mock.calls).toEqual([['first'], ['last']]);
    expect(mockExchange.emit('first', {close: '50000'})).toBe(false);
    expect(mockExchange.emit('last', {close: '50000'})).toBe(false);
    expect(telegram.sendMessage).not.toHaveBeenCalled();
    expect(mockWatchModel.destroy).not.toHaveBeenCalled();

    mockExchange.emit('other', {close: '50000'});
    await vi.waitFor(() => expect(mockWatchModel.destroy).toHaveBeenCalledWith(2));
    expect(telegram.sendMessage).toHaveBeenCalledWith('telegram:42', expect.stringContaining('Price Alert Triggered'));
  });

  it('releases a topic that arrives after removal without attaching a listener or announcing it', async () => {
    const telegram = createMockPlatform();
    const monitor = new WatchMonitor(new PlatformDispatcher(new Map([['telegram', telegram]])));
    const topic = Promise.withResolvers<string>();
    mockExchange.watchCandles.mockReturnValueOnce(topic.promise);
    mockWatchModel.findAllOrderedById.mockReturnValueOnce([createWatchRow()]);

    const starting = monitor.start();
    monitor.stopForAccount(7);
    topic.resolve('late');
    await starting;

    expect(mockExchange.unwatchCandles).toHaveBeenCalledWith('late');
    expect(mockExchange.listenerCount('late')).toBe(0);
    expect(telegram.sendMessage).not.toHaveBeenCalled();
  });

  it('skips new subscriptions, restarts and alerts while the account is being removed', async () => {
    const removing = new Set<number>();
    const telegram = createMockPlatform();
    const monitor = new WatchMonitor(new PlatformDispatcher(new Map([['telegram', telegram]])), removing);
    await monitor.subscribeToWatch(createWatchRow());
    removing.add(7);
    mockExchange.emit('topic-1', {close: '50000'});
    await monitor.subscribeToWatch(createWatchRow({id: 2}));
    await monitor.restartForAccount(7);

    expect(telegram.sendMessage).not.toHaveBeenCalled();
    expect(mockExchange.watchCandles).toHaveBeenCalledTimes(1);
    expect(mockExchange.unwatchCandles).not.toHaveBeenCalled();
    expect(mockWatchModel.findByAccountIds).not.toHaveBeenCalled();
  });

  it('propagates a failed unsubscribe and keeps the watch available for a retry', async () => {
    const monitor = new WatchMonitor(new PlatformDispatcher(new Map()));
    await monitor.subscribeToWatch(createWatchRow());
    mockExchange.unwatchCandles.mockImplementationOnce(() => {
      throw new Error('Unsubscribe failed');
    });

    expect(() => monitor.stopForAccount(7)).toThrow('Unsubscribe failed');
    monitor.stopForAccount(7);
    expect(mockExchange.unwatchCandles.mock.calls).toEqual([['topic-1'], ['topic-1']]);
    expect(mockExchange.listenerCount('topic-1')).toBe(0);
  });

  it('allows a failed start to be retried', async () => {
    const monitor = new WatchMonitor(new PlatformDispatcher(new Map()));
    mockExchange.watchCandles.mockRejectedValueOnce(new Error('Connection failed'));
    await expect(monitor.subscribeToWatch(createWatchRow())).rejects.toThrow('Connection failed');
    await monitor.subscribeToWatch(createWatchRow());
    expect(mockExchange.listenerCount('topic-1')).toBe(1);
  });
});

describe('WatchMonitor.restartForAccount', () => {
  it('tears down and recreates an active subscription from a freshly loaded row', async () => {
    const monitor = new WatchMonitor(new PlatformDispatcher(new Map()));
    const row = createWatchRow();
    await monitor.subscribeToWatch(row);
    expect(mockExchange.watchCandles).toHaveBeenCalledTimes(1);

    const freshRow = createWatchRow({alertPrice: '51000'});
    mockWatchModel.findByAccountIds.mockReturnValue([row]);
    mockWatchModel.findByPk.mockReturnValue(freshRow);

    await monitor.restartForAccount(7);

    expect(mockExchange.unwatchCandles).toHaveBeenCalledWith('topic-1');
    expect(mockWatchModel.findByPk).toHaveBeenCalledWith(1);
    // Re-subscribe issues a second watchCandles call for the reloaded row.
    expect(mockExchange.watchCandles).toHaveBeenCalledTimes(2);
  });

  it('skips watches that have no active subscription', async () => {
    const monitor = new WatchMonitor(new PlatformDispatcher(new Map()));
    mockWatchModel.findByAccountIds.mockReturnValue([createWatchRow({id: 99})]);

    await monitor.restartForAccount(7);

    expect(mockExchange.unwatchCandles).not.toHaveBeenCalled();
    expect(mockWatchModel.findByPk).not.toHaveBeenCalled();
  });
});
