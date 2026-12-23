import {beforeEach, describe, expect, it, vi} from 'vitest';
import type {Strategy, StrategyAttributes} from '../../database/models/Strategy.js';
import type {StrategyStatus} from '../../service/StrategyMonitor.js';

const {findByUserIdAndId} = vi.hoisted(() => ({
  findByUserIdAndId: vi.fn<(userId: string, id: number) => StrategyAttributes | undefined>(),
}));

vi.mock(import('../../database/models/Strategy.js'), () => ({
  Strategy: {findByUserIdAndId} as unknown as typeof Strategy,
}));

const {strategyStart} = await import('./strategyStart.js');

const row: StrategyAttributes = {
  accountId: 7,
  config: '{}',
  createdAt: null,
  id: 5,
  pair: 'BTC,USD',
  state: null,
  strategyName: '@typedtrader/strategy-buy-once',
};

function monitorWith(status: StrategyStatus) {
  const statusOf = vi.fn<(strategyId: number) => StrategyStatus>().mockReturnValue(status);
  const subscribeToStrategy = vi.fn<(row: StrategyAttributes) => Promise<void>>().mockResolvedValue(undefined);
  return {statusOf, subscribeToStrategy};
}

describe('strategyStart', {concurrent: false}, () => {
  beforeEach(() => {
    vi.clearAllMocks();
    findByUserIdAndId.mockReturnValue(row);
  });

  it('starts a strategy that is not running', async () => {
    const monitor = monitorWith('stopped');
    monitor.subscribeToStrategy.mockImplementation(async () => {
      monitor.statusOf.mockReturnValue('running');
    });

    expect(await strategyStart('5', 'telegram:42', monitor)).toMatch(/"5".* started$/);
    expect(monitor.subscribeToStrategy).toHaveBeenCalledWith(row);
  });

  it('does not claim a start that was skipped, as for an account being removed', async () => {
    expect(await strategyStart('5', 'telegram:42', monitorWith('stopped'))).toContain('did not start');
  });

  it.each<[StrategyStatus, string]>([
    ['running', 'already running'],
    ['starting', 'already starting'],
    ['stuck', '/strategyRemove 5'],
  ])('leaves a strategy that is %s alone', async (status, answer) => {
    const monitor = monitorWith(status);

    expect(await strategyStart('5', 'telegram:42', monitor)).toContain(answer);
    expect(monitor.subscribeToStrategy).not.toHaveBeenCalled();
  });

  it('does not start a strategy of another user', async () => {
    findByUserIdAndId.mockReturnValue(undefined);
    const monitor = monitorWith('stopped');

    expect(await strategyStart('5', 'telegram:7', monitor)).toBe('Strategy with ID "5" not found');
    expect(findByUserIdAndId).toHaveBeenCalledWith('telegram:7', 5);
    expect(monitor.subscribeToStrategy).not.toHaveBeenCalled();
  });

  it('answers with the reason when it fails again', async () => {
    const monitor = monitorWith('stopped');
    monitor.subscribeToStrategy.mockRejectedValue(new Error('open orders'));

    expect(await strategyStart('5', 'telegram:42', monitor)).toBe('Error starting strategy: open orders');
  });
});
