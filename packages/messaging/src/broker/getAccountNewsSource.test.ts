import {describe, expect, it, vi} from 'vitest';
import {AlpacaBroker, AlpacaNews, Trading212Broker} from '@typedtrader/exchange';
import type {Account, AccountAttributes} from '../database/models/Account.js';
import {getAccountNewsSource} from './getAccountNewsSource.js';

const alpaca: AccountAttributes = {
  apiKey: 'key',
  apiSecret: 'secret',
  brokerAccountId: null,
  createdAt: null,
  exchange: AlpacaBroker.NAME,
  id: 1,
  isPaper: false,
  marketDataAccountId: null,
  name: 'alpaca-live',
  updatedAt: null,
  userId: 'telegram:42',
};
const trading212 = {...alpaca, exchange: Trading212Broker.NAME};
const accounts: AccountAttributes[] = [
  alpaca,
  {...trading212, id: 2, marketDataAccountId: 1},
  {...trading212, id: 3},
  {...trading212, id: 4, marketDataAccountId: 1, userId: 'telegram:99'},
];

vi.mock(import('../database/models/Account.js'), () => ({
  Account: {
    findByUserIdAndId: (userId: string, id: number) =>
      accounts.find(account => account.userId === userId && account.id === id),
  } as unknown as typeof Account,
}));

describe('getAccountNewsSource', () => {
  it('reads the news with the Alpaca account itself or the one it is linked to', () => {
    expect(getAccountNewsSource('telegram:42', 1)).toBeInstanceOf(AlpacaNews);
    expect(getAccountNewsSource('telegram:42', 2)).toBeInstanceOf(AlpacaNews);
  });

  it('has none for an account without an Alpaca one', () => {
    expect(getAccountNewsSource('telegram:42', 3)).toBeUndefined();
  });

  it('refuses the Alpaca account of another owner', () => {
    expect(() => getAccountNewsSource('telegram:99', 4)).toThrow('does not belong to you');
  });
});
