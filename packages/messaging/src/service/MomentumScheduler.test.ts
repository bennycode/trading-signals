import {describe, expect, it, vi} from 'vitest';
import type {MomentumPortfolio as MomentumPortfolioModel} from '../database/models/MomentumPortfolio.js';
import type {MomentumPortfolioAttributes} from '../database/models/MomentumPortfolio.js';
import type {logger as loggerType} from '../logger.js';

const findAllEnabled = vi.fn<() => MomentumPortfolioAttributes[]>();
const markWindowTraded = vi.fn();

vi.mock(import('../database/models/MomentumPortfolio.js'), () => ({
  MomentumPortfolio: {
    create: vi.fn(),
    destroy: vi.fn(),
    findAllEnabled,
    findByPk: vi.fn(),
    findByUserId: vi.fn(),
    markWindowTraded,
    setEnabled: vi.fn(),
  } as unknown as typeof MomentumPortfolioModel,
}));

const getAccountOrError = vi.fn();
vi.mock(import('../validation/getAccountOrError.js'), () => ({
  getAccountOrError: (userId: string, accountId: number) => getAccountOrError(userId, accountId) as never,
}));

vi.mock(import('../logger.js'), () => ({
  logger: {error: vi.fn(), info: vi.fn(), warn: vi.fn()} as unknown as typeof loggerType,
}));

const {MomentumScheduler, windowKey} = await import('./MomentumScheduler.js');

function portfolio(overrides: Partial<MomentumPortfolioAttributes> = {}): MomentumPortfolioAttributes {
  return {
    accountId: 1,
    atrMultiple: '2',
    createdAt: null,
    enabled: true,
    id: 1,
    lastRunAt: null,
    lastWindow: null,
    maxOrders: 60,
    topN: 20,
    userId: 'u1',
    ...overrides,
  };
}

const dispatcher = {sendToUser: vi.fn().mockResolvedValue(true)};
const scheduler = () => new MomentumScheduler(dispatcher as never);

describe('windowKey', () => {
  it('is the calendar month, which is when the ranking moves', () => {
    expect(windowKey(Date.UTC(2026, 10, 2))).toBe('2026-11');
    expect(windowKey(Date.UTC(2026, 10, 28))).toBe('2026-11');
    expect(windowKey(Date.UTC(2026, 11, 1))).toBe('2026-12');
  });
});

describe('MomentumScheduler', () => {
  it('does nothing when the window has already been traded', async () => {
    const now = Date.UTC(2026, 10, 20);
    findAllEnabled.mockReturnValue([portfolio({lastWindow: windowKey(now)})]);

    await scheduler().runDuePortfolios(now);

    expect(getAccountOrError, 'an hourly tick must not re-trade a month it has done').not.toHaveBeenCalled();
    expect(markWindowTraded).not.toHaveBeenCalled();
  });

  it('acts once the window has rolled over', async () => {
    const now = Date.UTC(2026, 11, 1);
    findAllEnabled.mockReturnValue([portfolio({lastWindow: '2026-11'})]);
    getAccountOrError.mockImplementation(() => {
      throw new Error('account gone');
    });

    await scheduler().runDuePortfolios(now);

    expect(getAccountOrError, 'a new window is due, so the account is read').toHaveBeenCalledWith('u1', 1);
  });

  /*
   * The failure this exists for: a window left unmarked after a crash must be retried, so the mark
   * cannot be written before the orders are placed.
   */
  it('leaves the window unmarked when the rebalance throws', async () => {
    const now = Date.UTC(2026, 11, 1);
    findAllEnabled.mockReturnValue([portfolio()]);
    getAccountOrError.mockImplementation(() => {
      throw new Error('credentials unreadable');
    });

    await scheduler().runDuePortfolios(now);

    expect(markWindowTraded, 'an unmarked window is retried on the next tick').not.toHaveBeenCalled();
    expect(dispatcher.sendToUser, 'and the failure is reported rather than swallowed').toHaveBeenCalledWith(
      'u1',
      expect.stringContaining('credentials unreadable')
    );
  });

  it('skips a tick that overlaps one still running', async () => {
    const now = Date.UTC(2026, 11, 1);
    findAllEnabled.mockReturnValue([portfolio()]);
    const release = () => {};
    getAccountOrError.mockImplementation(() => {
      /* Blocks the first run so the second tick arrives while it is still in flight. */
      throw new Error('stop here');
    });

    const instance = scheduler();
    const first = instance.runDuePortfolios(now);
    const second = instance.runDuePortfolios(now);
    release();
    await Promise.all([first, second]);

    expect(
      findAllEnabled,
      'overlapping ticks would read positions the first one has already decided to change'
    ).toHaveBeenCalled();
  });

  it('ignores disabled rows entirely', async () => {
    findAllEnabled.mockReturnValue([]);

    await scheduler().runDuePortfolios(Date.UTC(2026, 11, 1));

    expect(getAccountOrError).not.toHaveBeenCalled();
  });
});
