import {beforeEach, describe, expect, it, vi} from 'vitest';
import type {createStrategy, isAccountStrategy} from 'trading-strategies';
import type {AccountAttributes} from '../../database/models/Account.js';
import type {Strategy, StrategyAttributes} from '../../database/models/Strategy.js';
import type {getAccountOrError} from '../../validation/getAccountOrError.js';

const {account, instantiate, isWholeAccount, mockStrategyModel} = vi.hoisted(() => ({
  account: vi.fn<typeof getAccountOrError>(),
  instantiate: vi.fn<typeof createStrategy>(),
  isWholeAccount: vi.fn<typeof isAccountStrategy>(),
  mockStrategyModel: {
    create: vi.fn<typeof Strategy.create>(),
    findByUserIdAndId: vi.fn<(userId: string, id: number) => StrategyAttributes | undefined>(),
  },
}));

vi.mock(import('trading-strategies'), () => ({
  createStrategy: instantiate,
  isAccountStrategy: isWholeAccount,
}));

vi.mock(import('../../database/models/Strategy.js'), () => ({
  Strategy: mockStrategyModel as unknown as typeof Strategy,
}));

vi.mock(import('../../validation/getAccountOrError.js'), () => ({getAccountOrError: account}));

const {strategyConfig} = await import('./strategyConfig.js');
const {strategyCopy} = await import('./strategyCopy.js');
const {strategyState} = await import('./strategyState.js');

const source: StrategyAttributes = {
  accountId: 1,
  config: '{"threshold":1}',
  createdAt: null,
  id: 5,
  pair: 'BTC,USD',
  state: '{"position":"long"}',
  strategyName: '@typedtrader/strategy-buy-once',
};

const target: AccountAttributes = {
  apiKey: 'key',
  apiSecret: 'secret',
  brokerAccountId: null,
  createdAt: null,
  exchange: 'Alpaca',
  id: 2,
  isPaper: true,
  marketDataAccountId: null,
  name: 'paper',
  updatedAt: null,
  userId: 'telegram:42',
};

describe('strategy command ownership', {concurrent: false}, () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockStrategyModel.findByUserIdAndId.mockReturnValue(source);
    mockStrategyModel.create.mockReturnValue({...source, accountId: target.id, id: 6});
    account.mockReturnValue(target);
    isWholeAccount.mockReturnValue(false);
  });

  it('returns the generic not-found response before inspecting a strategy rejected by the owner-scoped lookup', async () => {
    mockStrategyModel.findByUserIdAndId.mockReturnValue(undefined);

    const configResult = await strategyConfig('5', 'telegram:42');
    const stateResult = await strategyState('5', 'telegram:42');
    const copyResult = await strategyCopy('5 2 BTC,USD', 'telegram:42');

    expect(configResult).toBe('Strategy with ID "5" not found');
    expect(stateResult).toBe('Strategy with ID "5" not found');
    expect(copyResult.message).toBe('Strategy with ID "5" not found');
    expect(mockStrategyModel.findByUserIdAndId).toHaveBeenCalledTimes(3);
    expect(isWholeAccount).not.toHaveBeenCalled();
    expect(account).not.toHaveBeenCalled();
    expect(instantiate).not.toHaveBeenCalled();
    expect(mockStrategyModel.create).not.toHaveBeenCalled();
  });

  it('preserves config, state, and copy behavior for an owned strategy', async () => {
    const configResult = await strategyConfig('5', 'telegram:42');
    const stateResult = await strategyState('5', 'telegram:42');
    const copyResult = await strategyCopy('5 2 BTC,USD', 'telegram:42');

    expect(configResult).toContain('"threshold": 1');
    expect(stateResult).toContain('"position": "long"');
    expect(copyResult.strategy?.id).toBe(6);
    expect(account).toHaveBeenCalledWith('telegram:42', 2);
    expect(mockStrategyModel.create).toHaveBeenCalledOnce();
  });

  it('says in plain text that nothing was saved yet, since the chat renders no italics', async () => {
    mockStrategyModel.findByUserIdAndId.mockReturnValue({...source, state: null});

    expect(await strategyState('5', 'telegram:42')).toMatch(/\nNo state persisted yet\.$/);
  });

  it('still rejects an owned account-wide strategy after the owner-scoped lookup', async () => {
    isWholeAccount.mockReturnValue(true);

    const result = await strategyCopy('5 2 BTC,USD', 'telegram:42');

    expect(result.message).toContain('whole account cannot be copied');
    expect(mockStrategyModel.findByUserIdAndId).toHaveBeenCalledWith('telegram:42', 5);
    expect(account).not.toHaveBeenCalled();
    expect(mockStrategyModel.create).not.toHaveBeenCalled();
  });
});
