import {beforeEach, describe, expect, it, vi} from 'vitest';
import type {Strategy, StrategyAttributes} from '../../database/models/Strategy.js';
import type {getAccountOrError} from '../../validation/getAccountOrError.js';

const {mockStrategyModel} = vi.hoisted(() => ({
  mockStrategyModel: {destroy: vi.fn(), findByPk: vi.fn<(id: number) => StrategyAttributes | undefined>()},
}));

vi.mock(import('../../database/models/Strategy.js'), () => ({
  Strategy: mockStrategyModel as unknown as typeof Strategy,
}));

vi.mock(import('../../validation/getAccountOrError.js'), () => ({
  getAccountOrError: vi.fn() as unknown as typeof getAccountOrError,
}));

const {strategyRemove} = await import('./strategyRemove.js');

describe('strategyRemove', {concurrent: false}, () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockStrategyModel.findByPk.mockReturnValue({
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
  });

  it('keeps the row when the stop fails, so the strategy can be removed again', async () => {
    const result = await strategyRemove('5', 'telegram:42', async () => {
      throw new Error('Orders are still being cancelled.');
    });

    expect(mockStrategyModel.destroy).not.toHaveBeenCalled();
    expect(result.message).toContain('still being cancelled');
  });
});
