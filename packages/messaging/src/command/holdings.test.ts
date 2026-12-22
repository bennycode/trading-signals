import {AlpacaBrokerMock, OrderPosition, type Holding} from '@typedtrader/exchange';
import {beforeEach, describe, expect, it, vi} from 'vitest';
import {getAccountBrokerClient} from '../broker/getAccountBrokerClient.js';
import type {Account, AccountAttributes} from '../database/models/Account.js';

const {mockAccountModel} = vi.hoisted(() => ({
  mockAccountModel: {
    findByUserId: vi.fn<(userId: string) => AccountAttributes[]>(),
    findByUserIdAndId: vi.fn<(userId: string, id: number) => AccountAttributes | undefined>(),
  },
}));

vi.mock(import('../broker/getAccountBrokerClient.js'));
vi.mock(import('../database/models/Account.js'), () => ({
  Account: mockAccountModel as unknown as typeof Account,
}));

const {holdings} = await import('./holdings.js');

const userId = 'telegram:42';

const account = (id: number, name: string, isPaper = false): AccountAttributes => ({
  apiKey: 'key',
  apiSecret: 'secret',
  brokerAccountId: null,
  createdAt: null,
  exchange: 'Trading212',
  id,
  isPaper,
  marketDataAccountId: null,
  name,
  updatedAt: null,
  userId,
});

const holding = (symbol: string, overrides: Partial<Holding> = {}): Holding => ({
  costBasis: '100',
  currency: 'EUR',
  position: OrderPosition.LONG,
  size: '1',
  symbol,
  value: '100',
  ...overrides,
});

/** Accounts by name, each with what its broker answers. */
function setup(answers: Record<string, Holding[] | Error>) {
  mockAccountModel.findByUserId.mockReturnValue(
    Object.keys(answers).map((name, index) => account(index + 1, name, name === 'Demo'))
  );
  vi.mocked(getAccountBrokerClient).mockImplementation(({name}) => {
    const answer = answers[name] ?? [];
    return Object.assign(new AlpacaBrokerMock({balances: new Map()}), {
      getCandles: async () => [],
      getRecentCandlesForPairs: async () => new Map(),
      listHoldings: async () => {
        if (answer instanceof Error) {
          throw answer;
        }
        return answer;
      },
    });
  });
}

describe('holdings', {concurrent: false}, () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('lists the largest position first, with profit and a total', async () => {
    setup({
      Main: [
        holding('SAP', {costBasis: '1000', size: '4.123456', value: '900'}),
        holding('NET', {costBasis: '2998.03', size: '9.8', value: '3562.79'}),
      ],
    });

    expect(await holdings('', userId)).toBe(
      [
        '**Main (Live), EUR**',
        '```',
        'Symbol  Amount    Value   Profit      %',
        '------  ------  -------  -------  -----',
        'NET        9.8  3562.79  +564.76  +18.8',
        'SAP     4.1235   900.00  -100.00  -10.0',
        'Total           4462.79  +464.76  +11.6',
        '```',
      ].join('\n')
    );
  });

  it('shows the profit of a short that fell in price as a gain', async () => {
    setup({
      Main: [holding('SHOP', {costBasis: '-300', position: OrderPosition.SHORT, size: '3', value: '-270'})],
    });

    expect(await holdings('', userId)).toContain('SHOP        -3  -270.00  +30.00  +10.0');
  });

  it('keeps the digits of a sliver of a coin', async () => {
    setup({Main: [holding('BTC', {size: '0.0000123456'})]});

    expect(await holdings('', userId)).toContain('0.00001235');
  });

  it('gives no percentage for shares that cost nothing', async () => {
    setup({Main: [holding('GIFT', {costBasis: '0', value: '12'})]});

    expect(await holdings('', userId)).toMatch(/GIFT +1 +12\.00 +\+12\.00 +\?/);
  });

  it('leaves the total unknown when a position does not say what it cost', async () => {
    setup({Main: [holding('NET', {value: '150'}), holding('NEW', {costBasis: undefined})]});

    const total = (await holdings('', userId)).split('\n').find(line => line.startsWith('Total'));

    expect(total?.split(/\s+/)).toEqual(['Total', '250.00', '?', '?']);
  });

  it('does not add up different currencies', async () => {
    setup({Main: [holding('SAP'), holding('AAPL', {currency: 'USD'})]});

    const text = await holdings('', userId);

    expect(text).toContain('**Main (Live), EUR**');
    expect(text).toContain('**Main (Live), USD**');
    expect(text).not.toContain('Total');
  });

  it('shows the other accounts when one cannot be read', async () => {
    setup({Broken: new Error('Invalid API key'), Demo: [], Main: [holding('NET')]});

    const text = await holdings('', userId);

    expect(text).toContain('**Broken (Live)**\nError: Invalid API key');
    expect(text).toContain('**Demo (Paper)**\nNo holdings');
    expect(text).toContain('NET');
  });

  it('shows only the account asked for, and only to its owner', async () => {
    setup({Main: [holding('NET')]});
    mockAccountModel.findByUserIdAndId.mockReturnValueOnce(account(1, 'Main'));

    expect(await holdings('1', userId)).toContain('NET');
    expect(mockAccountModel.findByUserIdAndId).toHaveBeenCalledWith(userId, 1);
    expect(mockAccountModel.findByUserId).not.toHaveBeenCalled();

    mockAccountModel.findByUserIdAndId.mockReturnValueOnce(undefined);

    expect(await holdings('2', userId)).toContain('not found or does not belong to you');
  });

  it('says so when there is no account', async () => {
    setup({});

    expect(await holdings('', userId)).toBe('No accounts found');
  });
});
