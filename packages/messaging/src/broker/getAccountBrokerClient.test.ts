import {assert, describe, it, expect, vi, beforeEach} from 'vitest';
import type {
  AlpacaBroker,
  AlpacaMarketData,
  FallbackMarketData,
  IbkrBroker,
  MarketDataSource,
  getBrokerClient,
} from '@typedtrader/exchange';
import type {Account, AccountAttributes} from '../database/models/Account.js';

const {AlpacaMarketDataMock, extraMarketDataOf, FallbackMarketDataMock, getBrokerClientMock, mockAccountModel} =
  vi.hoisted(() => {
    return {
      AlpacaMarketDataMock: vi.fn(function (this: Record<string, unknown>, options: unknown) {
        this.options = options;
      }),
      extraMarketDataOf: vi.fn((_userId: string): MarketDataSource[] => []),
      FallbackMarketDataMock: vi.fn(class {}),
      getBrokerClientMock: vi.fn(
        (_account?: unknown, _options?: {marketData?: unknown; onAccountIdResolved?: (accountId: string) => void}) => ({
          broker: true,
        })
      ),
      mockAccountModel: {findByUserIdAndId: vi.fn(), update: vi.fn()},
    };
  });

vi.mock(import('@typedtrader/exchange'), () => ({
  AlpacaBroker: {NAME: 'Alpaca'} as unknown as typeof AlpacaBroker,
  AlpacaMarketData: AlpacaMarketDataMock as unknown as typeof AlpacaMarketData,
  FallbackMarketData: FallbackMarketDataMock as unknown as typeof FallbackMarketData,
  getBrokerClient: getBrokerClientMock as unknown as typeof getBrokerClient,
  IbkrBroker: class {
    static readonly NAME = 'InteractiveBrokers';
  } as unknown as typeof IbkrBroker,
}));

vi.mock(import('../database/models/Account.js'), () => ({
  Account: mockAccountModel as unknown as typeof Account,
}));

vi.mock(import('./extraMarketData.js'), () => ({extraMarketDataOf}));

const {buildMarketDataFromAccount, getAccountBrokerClient} = await import('./getAccountBrokerClient.js');

function makeAccount(overrides: Partial<AccountAttributes> = {}): AccountAttributes {
  return {
    apiKey: 'key',
    apiSecret: 'secret',
    brokerAccountId: null,
    createdAt: null,
    exchange: 'Alpaca',
    id: 1,
    isPaper: true,
    marketDataAccountId: null,
    name: 'My Account',
    updatedAt: null,
    userId: 'user-1',
    ...overrides,
  };
}

describe('getAccountBrokerClient', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('builds a client without market data when the account references none', () => {
    const account = makeAccount({exchange: 'Alpaca', marketDataAccountId: null});

    getAccountBrokerClient(account);

    expect(mockAccountModel.findByUserIdAndId).not.toHaveBeenCalled();
    expect(AlpacaMarketDataMock).not.toHaveBeenCalled();
    expect(getBrokerClientMock).toHaveBeenCalledWith(
      {apiKey: 'key', apiSecret: 'secret', exchangeId: 'Alpaca', isPaper: true},
      undefined
    );
  });

  it('passes the persisted broker identity to an IBKR client', () => {
    const account = makeAccount({brokerAccountId: 'DU1234567', exchange: 'InteractiveBrokers'});

    getAccountBrokerClient(account);

    expect(getBrokerClientMock).toHaveBeenCalledWith(
      {
        accountId: 'DU1234567',
        apiKey: 'key',
        apiSecret: 'secret',
        exchangeId: 'InteractiveBrokers',
        isPaper: true,
      },
      undefined
    );
  });

  it('persists an IBKR identity discovered for a migrated account', () => {
    const account = makeAccount({brokerAccountId: null, exchange: 'InteractiveBrokers'});

    getAccountBrokerClient(account);
    const [, options] = getBrokerClientMock.mock.calls[0] ?? [];
    options?.onAccountIdResolved?.('DU7654321');

    expect(mockAccountModel.update).toHaveBeenCalledWith(1, {brokerAccountId: 'DU7654321'});
  });

  it('refuses a stored IBKR row without credentials', () => {
    const account = makeAccount({apiKey: '', apiSecret: '', exchange: 'InteractiveBrokers'});

    expect(() => getAccountBrokerClient(account)).toThrow(/gateway principal cannot be verified/);
    expect(getBrokerClientMock).not.toHaveBeenCalled();
  });

  it('resolves the referenced account into an AlpacaMarketData and passes it through', () => {
    const source = makeAccount({apiKey: 'alp-key', apiSecret: 'alp-secret', exchange: 'Alpaca', id: 7, isPaper: false});
    mockAccountModel.findByUserIdAndId.mockReturnValue(source);
    const account = makeAccount({exchange: 'Trading212', id: 2, marketDataAccountId: 7, userId: 'user-1'});

    getAccountBrokerClient(account);

    expect(mockAccountModel.findByUserIdAndId).toHaveBeenCalledWith('user-1', 7);
    // Market data must be built from the SOURCE account's own credentials and environment.
    expect(AlpacaMarketDataMock).toHaveBeenCalledWith({
      apiKey: 'alp-key',
      apiSecret: 'alp-secret',
      usePaperTrading: false,
    });
    const [firstCall] = getBrokerClientMock.mock.calls;
    assert.exists(firstCall);
    const [, options] = firstCall;
    expect(options?.marketData).toBeInstanceOf(AlpacaMarketDataMock);
  });

  it('throws when the referenced market-data account is missing', () => {
    mockAccountModel.findByUserIdAndId.mockReturnValue(undefined);
    const account = makeAccount({exchange: 'Trading212', marketDataAccountId: 99});

    expect(() => getAccountBrokerClient(account)).toThrow(/not found/i);
    expect(getBrokerClientMock).not.toHaveBeenCalled();
  });

  it('throws when the referenced account cannot serve as a market-data source', () => {
    const source = makeAccount({exchange: 'Trading212', id: 5});
    mockAccountModel.findByUserIdAndId.mockReturnValue(source);
    const account = makeAccount({exchange: 'Trading212', marketDataAccountId: 5});

    expect(() => getAccountBrokerClient(account)).toThrow(/cannot be used as a market-data source/i);
    expect(getBrokerClientMock).not.toHaveBeenCalled();
  });
});

// Sequential: the tests share the mocks they count calls on.
describe('buildMarketDataFromAccount', {concurrent: false}, () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('uses the account alone while its user has added no other source', () => {
    expect(buildMarketDataFromAccount(makeAccount())).toBeInstanceOf(AlpacaMarketDataMock);
    expect(FallbackMarketDataMock).not.toHaveBeenCalled();
  });

  it('asks the account first and the sources its user added after it', () => {
    const extra = {name: 'extra'} as unknown as MarketDataSource;
    extraMarketDataOf.mockReturnValueOnce([extra]);
    const account = makeAccount();
    buildMarketDataFromAccount(account);

    expect(extraMarketDataOf).toHaveBeenCalledWith(account.userId);
    expect(FallbackMarketDataMock).toHaveBeenCalledWith(expect.any(AlpacaMarketDataMock), extra);
  });

  it('throws for an exchange without its own market-data feed', () => {
    const source = makeAccount({exchange: 'Trading212'});
    expect(() => buildMarketDataFromAccount(source)).toThrow(/cannot be used as a market-data source/i);
  });
});
