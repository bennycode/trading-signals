import {beforeEach, describe, expect, it, vi} from 'vitest';
import {AlpacaBroker, TradingPair} from '@typedtrader/exchange';
import type {AccountAttributes} from '../../database/models/Account.js';
import type {WatchAttributes} from '../../database/models/Watch.js';

const {accounts, createdWatches, getLatestCandle} = vi.hoisted(() => ({
  accounts: new Array<AccountAttributes>(),
  createdWatches: new Array<Omit<WatchAttributes, 'createdAt' | 'id'>>(),
  getLatestCandle: vi.fn(async () => ({close: '200'})),
}));

vi.mock('../../broker/getAccountBrokerClient.js', () => ({
  getAccountBrokerClient: () => ({getLatestCandle, getSmallestInterval: () => 60_000}),
}));
vi.mock('../../database/models/Account.js', () => ({
  Account: {
    findByPk: (id: number) => accounts.find(account => account.id === id),
    findByUserId: (userId: string) => accounts.filter(account => account.userId === userId),
  },
}));
vi.mock('../../database/models/Watch.js', () => ({
  Watch: {
    create: (watch: Omit<WatchAttributes, 'createdAt' | 'id'>) => {
      createdWatches.push(watch);
      return {...watch, id: 7};
    },
  },
}));

const {accountChoices, accountKeyboard, pickedValue} = await import('./accountPicker.js');
const {createWatch} = await import('./createWatch.js');
const {pickMarketDataAccount} = await import('./pickMarketDataAccount.js');

const account = (id: number, isPaper: boolean, exchange: string = AlpacaBroker.NAME): AccountAttributes => ({
  apiKey: 'key',
  apiSecret: 'secret',
  brokerAccountId: null,
  createdAt: '',
  exchange,
  id,
  isPaper,
  marketDataAccountId: null,
  name: `Account ${id}`,
  updatedAt: null,
  userId: 'telegram:1',
});

const newWatch = {
  accountId: 1,
  interval: '1m',
  pair: new TradingPair('SHOP', 'USD'),
  pairStr: 'SHOP,USD',
  userId: 'telegram:1',
};

beforeEach(() => {
  accounts.length = 0;
  createdWatches.length = 0;
});

describe('createWatch', () => {
  it.each([
    {alertPrice: '210', direction: 'up', type: 'percent', value: 5},
    {alertPrice: '190', direction: 'down', type: 'percent', value: 5},
    {alertPrice: '203', direction: 'up', type: 'absolute', value: 3},
    {alertPrice: '197', direction: 'down', type: 'absolute', value: 3},
  ] as const)('alerts at $alertPrice for $value $type $direction', async ({alertPrice, direction, type, value}) => {
    accounts.push(account(1, true));

    const result = await createWatch({...newWatch, direction, threshold: {direction, type, value}});

    expect(result).toMatchObject({alertPrice, baselinePrice: '200', ok: true});
    expect(createdWatches).toMatchObject([{alertPrice, pair: 'SHOP,USD', thresholdDirection: direction}]);
  });

  it("refuses another user's account", async () => {
    accounts.push(account(1, true));

    const result = await createWatch({
      ...newWatch,
      direction: 'up',
      threshold: {direction: 'up', type: 'percent', value: 5},
      userId: 'telegram:2',
    });

    expect(result).toEqual({error: 'Account not found.', ok: false});
    expect(createdWatches, 'nothing may be stored on an account of someone else').toEqual([]);
  });
});

describe('accountPicker', () => {
  it('reads back the account its button stands for', () => {
    accounts.push(account(12, true));

    const keyboard = accountKeyboard(accountChoices('telegram:1'), 'watchadd:acc:');
    const [[button] = []] = keyboard.reply_markup.inline_keyboard;

    expect(button?.text).toContain('paper');
    expect(pickedValue(button?.callback_data)).toBe('12');
  });

  it('keeps API keys out of what a wizard stores', () => {
    accounts.push(account(12, true));

    expect(accountChoices('telegram:1')).toEqual([
      {exchange: AlpacaBroker.NAME, id: 12, isPaper: true, name: 'Account 12'},
    ]);
  });
});

describe('pickMarketDataAccount', () => {
  const ask = async (picked: string) => {
    const editMessageText = vi.fn();
    const waitForCallbackQuery = vi.fn(async (_offered: string[]) => ({answerCallbackQuery: vi.fn(), match: picked}));
    const result = await pickMarketDataAccount(
      {external: async (load: () => unknown) => load(), waitForCallbackQuery} as never,
      {editMessageText} as never,
      {exchange: 'Trading212', header: '', isPaper: true, userId: 'telegram:1'}
    );
    return {editMessageText, offered: waitForCallbackQuery.mock.calls[0]?.[0], result};
  };

  it('offers only accounts that run in the same mode', async () => {
    accounts.push(account(1, false), account(2, true), account(3, true, 'Trading212'));

    const {offered, result} = await ask('accountadd:mds:2');

    expect(offered).toEqual(['accountadd:mds:2']);
    expect(result?.accountId).toBe(2);
  });

  it('explains what is missing when no account can feed it', async () => {
    accounts.push(account(1, false));

    const {editMessageText, result} = await ask('');

    expect(result).toBeUndefined();
    expect(editMessageText).toHaveBeenCalledWith(expect.stringContaining('Add a Paper'));
  });
});
