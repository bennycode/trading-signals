import {beforeEach, describe, expect, it, vi} from 'vitest';
import type {AccountAttributes} from '../../database/models/Account.js';
import type {Strategy, StrategyAttributes} from '../../database/models/Strategy.js';
import type {getAccountOrError} from '../../validation/getAccountOrError.js';

const {account, mockStrategyModel} = vi.hoisted(() => ({
  account: vi.fn<typeof getAccountOrError>(),
  mockStrategyModel: {
    create: vi.fn((row: Omit<StrategyAttributes, 'createdAt' | 'id' | 'state'>) => ({...row, id: 9})),
  },
}));

vi.mock(import('../../database/models/Strategy.js'), () => ({
  Strategy: mockStrategyModel as unknown as typeof Strategy,
}));

vi.mock(import('../../validation/getAccountOrError.js'), () => ({getAccountOrError: account}));

const {strategyAdd} = await import('./strategyAdd.js');

function accountOn(exchange: string): AccountAttributes {
  return {
    apiKey: 'k',
    apiSecret: 's',
    brokerAccountId: null,
    createdAt: null,
    exchange,
    id: 3,
    isPaper: true,
    marketDataAccountId: exchange === 'Trading212' ? 1 : null,
    name: exchange,
    updatedAt: null,
    userId: 'telegram:42',
  };
}

describe('strategyAdd', {concurrent: false}, () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each(['Alpaca', 'Trading212', 'InteractiveBrokers'])(
    'adds an account strategy on a %s account',
    async exchange => {
      account.mockReturnValue(accountOn(exchange));

      const result = await strategyAdd('@typedtrader/strategy-atr-trail 3 {"symbols":["META/USD"]}', 'telegram:42');

      expect(result.message).toContain('Strategy created');
      expect(result.message).toContain('Pair: META');
      expect(mockStrategyModel.create).toHaveBeenCalledOnce();
    }
  );

  it('refuses an account strategy on a Trading212 account that lost its market-data account', async () => {
    account.mockReturnValue({...accountOn('Trading212'), marketDataAccountId: null});

    const result = await strategyAdd('@typedtrader/strategy-atr-trail 3 {"symbols":["META/USD"]}', 'telegram:42');

    expect(result.message).toContain('/accountAdd');
    expect(mockStrategyModel.create).not.toHaveBeenCalled();
  });

  it('refuses an account strategy whose config it would not start with', async () => {
    account.mockReturnValue(accountOn('Trading212'));

    const result = await strategyAdd('@typedtrader/strategy-atr-trail 3 {"symbols":[]}', 'telegram:42');

    expect(result.message).toContain('Error creating strategy');
    expect(mockStrategyModel.create).not.toHaveBeenCalled();
  });
});
