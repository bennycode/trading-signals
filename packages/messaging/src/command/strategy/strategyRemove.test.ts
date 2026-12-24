import {AtrTrail} from 'trading-strategies';
import {beforeEach, describe, expect, it, vi} from 'vitest';
import type {Strategy, StrategyAttributes} from '../../database/models/Strategy.js';

const {mockStrategyModel} = vi.hoisted(() => ({
  mockStrategyModel: {
    destroy: vi.fn(),
    findByUserIdAndId: vi.fn<(userId: string, id: number) => StrategyAttributes | undefined>(),
  },
}));

vi.mock(import('../../database/models/Strategy.js'), () => ({
  Strategy: mockStrategyModel as unknown as typeof Strategy,
}));

const {strategyRemove} = await import('./strategyRemove.js');

describe('strategyRemove', {concurrent: false}, () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockStrategyModel.findByUserIdAndId.mockReturnValue({
      accountId: 7,
      config: '{}',
      createdAt: null,
      id: 5,
      pair: 'BTC,USD',
      state: null,
      strategyName: '@typedtrader/strategy-buy-once',
    });
  });

  it('stops the strategy before it deletes the row', async () => {
    const order: string[] = [];
    mockStrategyModel.destroy.mockImplementation(() => order.push('destroy'));

    const result = await strategyRemove('5', 'telegram:42', async () => {
      order.push('stop');
    });

    expect(order).toEqual(['stop', 'destroy']);
    expect(result.strategyId).toBe(5);
    expect(mockStrategyModel.findByUserIdAndId).toHaveBeenCalledWith('telegram:42', 5);
  });

  it('says that stops stay at the broker, but only for a strategy whose orders outlive it', async () => {
    const candles = await strategyRemove('5', 'telegram:42', async () => {});
    mockStrategyModel.findByUserIdAndId.mockReturnValue({
      accountId: 7,
      config: '{"atrMultiple":3,"symbols":["NET/USD"]}',
      createdAt: null,
      id: 6,
      pair: '*',
      state: null,
      strategyName: AtrTrail.NAME,
    });
    const account = await strategyRemove('6', 'telegram:42', async () => {});

    expect(candles.message).not.toContain('stay at the broker');
    expect(account.message).toContain('stay at the broker');
  });

  it('does not stop or remove a strategy outside the user-scoped lookup', async () => {
    mockStrategyModel.findByUserIdAndId.mockReturnValue(undefined);
    const stop = vi.fn();

    const result = await strategyRemove('5', 'telegram:42', stop);

    expect(result).toEqual({message: 'Strategy with ID "5" not found'});
    expect(stop).not.toHaveBeenCalled();
    expect(mockStrategyModel.destroy).not.toHaveBeenCalled();
  });

  it('keeps the row when the stop fails, so the strategy can be removed again', async () => {
    const result = await strategyRemove('5', 'telegram:42', async () => {
      throw new Error('Orders are still being cancelled.');
    });

    expect(mockStrategyModel.destroy).not.toHaveBeenCalled();
    expect(result.message).toContain('still being cancelled');
  });
});
