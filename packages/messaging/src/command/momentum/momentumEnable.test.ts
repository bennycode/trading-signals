import {describe, expect, it, vi} from 'vitest';
import type {MomentumPortfolio as MomentumPortfolioModel} from '../../database/models/MomentumPortfolio.js';
import type {MomentumPortfolioAttributes} from '../../database/models/MomentumPortfolio.js';

const findByPk = vi.fn<(id: number) => MomentumPortfolioAttributes | undefined>();
const setEnabled = vi.fn();

vi.mock(import('../../database/models/MomentumPortfolio.js'), () => ({
  MomentumPortfolio: {
    create: vi.fn(),
    destroy: vi.fn(),
    findAllEnabled: vi.fn(),
    findByPk,
    findByUserId: vi.fn(),
    markWindowTraded: vi.fn(),
    setEnabled,
  } as unknown as typeof MomentumPortfolioModel,
}));

const getAccountOrError = vi.fn();
vi.mock(import('../../validation/getAccountOrError.js'), () => ({
  getAccountOrError: (userId: string, accountId: number) => getAccountOrError(userId, accountId) as never,
}));

const {setMomentumEnabled} = await import('./momentumEnable.js');

function portfolio(overrides: Partial<MomentumPortfolioAttributes> = {}): MomentumPortfolioAttributes {
  return {
    accountId: 7,
    atrMultiple: '2',
    createdAt: null,
    enabled: false,
    id: 3,
    lastRunAt: null,
    lastWindow: null,
    maxOrders: 60,
    topN: 20,
    userId: 'owner',
    ...overrides,
  };
}

describe('setMomentumEnabled', () => {
  it('turns a portfolio on and says what it will do', () => {
    findByPk.mockReturnValue(portfolio());
    getAccountOrError.mockReturnValue({isPaper: true, name: 'Alpaca Paper'});

    const reply = setMomentumEnabled('3', 'owner', true);

    expect(setEnabled).toHaveBeenCalledWith(3, true);
    expect(reply, 'the destructive part of the first rebalance has to be said out loud').toContain(
      'sells everything in the account that is not in the ranking'
    );
    expect(reply).toContain('paper');
  });

  it('marks a live account as live', () => {
    findByPk.mockReturnValue(portfolio());
    getAccountOrError.mockReturnValue({isPaper: false, name: 'Alpaca Live'});

    expect(setMomentumEnabled('3', 'owner', true)).toContain('LIVE');
  });

  /* Enabling is what lets it trade, so row ownership alone must not be enough. */
  it('refuses a portfolio belonging to someone else', () => {
    findByPk.mockReturnValue(portfolio({userId: 'somebody-else'}));

    const reply = setMomentumEnabled('3', 'owner', true);

    expect(reply).toBe('No momentum portfolio with id 3.');
    expect(setEnabled, 'a row owned by another user must not be switched on').not.toHaveBeenCalled();
  });

  it('refuses when the account is not the caller’s', () => {
    findByPk.mockReturnValue(portfolio());
    getAccountOrError.mockImplementation(() => {
      throw new Error('Account not found');
    });

    expect(setMomentumEnabled('3', 'owner', true)).toContain('Account not found');
    expect(setEnabled).not.toHaveBeenCalled();
  });

  it('says so rather than writing when the state already matches', () => {
    findByPk.mockReturnValue(portfolio({enabled: true}));
    getAccountOrError.mockReturnValue({isPaper: true, name: 'Alpaca Paper'});

    expect(setMomentumEnabled('3', 'owner', true)).toBe('Momentum portfolio 3 is already on.');
    expect(setEnabled).not.toHaveBeenCalled();
  });

  it('explains that disabling does not interrupt a rebalance in flight', () => {
    findByPk.mockReturnValue(portfolio({enabled: true}));
    getAccountOrError.mockReturnValue({isPaper: true, name: 'Alpaca Paper'});

    expect(setMomentumEnabled('3', 'owner', false)).toContain('will finish');
  });

  it('asks for an id when given nothing usable', () => {
    expect(setMomentumEnabled('', 'owner', true)).toContain('/momentumEnable <id>');
    expect(setMomentumEnabled('abc', 'owner', false)).toContain('/momentumDisable <id>');
  });
});
