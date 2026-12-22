import {beforeEach, describe, expect, it, vi} from 'vitest';
import {
  AlpacaAPI,
  AlpacaBroker,
  OrderPosition,
  OrderSide,
  OrderType,
  Trading212Broker,
  TradingPair,
} from '@typedtrader/exchange';
import type {Account, AccountAttributes} from '../database/models/Account.js';
import type {logger} from '../logger.js';
import type {Notifier} from './Notifier.js';
import {withStopNews} from './stopNews.js';

const accounts: AccountAttributes[] = [];

vi.mock(import('../database/models/Account.js'), () => ({
  Account: {
    findByUserIdAndId: (userId: string, id: number) =>
      accounts.find(account => account.userId === userId && account.id === id),
  } as unknown as typeof Account,
}));

vi.mock(import('../logger.js'), () => ({
  logger: {debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn()} as unknown as typeof logger,
}));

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

const trading212: AccountAttributes = {...alpaca, exchange: Trading212Broker.NAME, id: 2, marketDataAccountId: 1};

/** The news a wrapped notifier is told of, for a stop that filled on the first of the accounts. */
async function newsFor(stored: [AccountAttributes, ...AccountAttributes[]], base = 'NET', counter = 'USD') {
  accounts.splice(0, Infinity, ...stored);
  const [{id, name, userId}] = stored;
  const notify = vi.fn<Notifier['notify']>().mockResolvedValue();
  await withStopNews({notify}).notify({
    accountId: id,
    accountName: name,
    fill: {
      created_at: '2026-10-30T15:00:00.000Z',
      fee: '0',
      feeAsset: 'USD',
      order_id: 'order-1',
      orderType: OrderType.STOP,
      pair: new TradingPair(base, counter),
      position: OrderPosition.LONG,
      price: '338.10',
      side: OrderSide.SELL,
      size: '37.29',
    },
    kind: 'stopFilled',
    userId,
  });
  expect(notify, 'the stop fill is told of whatever the lookup brings').toHaveBeenCalledOnce();
  return notify.mock.calls[0]?.[0].news;
}

describe('withStopNews', () => {
  const getNews = () => vi.mocked(AlpacaAPI.prototype.getNews);

  beforeEach(() => {
    vi.spyOn(AlpacaAPI.prototype, 'getNews').mockResolvedValue({news: [], next_page_token: null});
  });

  it.each([
    ['its own feed', alpaca],
    ['the Alpaca account it is linked to', trading212],
  ])('reads the three days before the fill from %s', async (_source, account) => {
    expect(await newsFor([account, alpaca])).toEqual([]);
    expect(getNews()).toHaveBeenCalledWith(
      {exclude_contentless: true, limit: 5, start: '2026-10-27T15:00:00.000Z', symbols: 'NET'},
      expect.any(AbortSignal)
    );
  });

  it.each([
    ['USD_US_EQ', 'USD'],
    ['BRK_B_US_EQ', 'BRK.B'],
    ['BRK.B', 'BRK.B'],
  ])('asks for %s as %s', async (base, symbols) => {
    await newsFor([alpaca], base);
    expect(getNews()).toHaveBeenCalledWith(expect.objectContaining({symbols}), expect.any(AbortSignal));
  });

  it.each([
    ['SAP', 'EUR'],
    ['CYBRl_EQ', 'USD'],
  ])('does not ask for %s in %s, which Alpaca does not cover', async (base, counter) => {
    expect(await newsFor([alpaca], base, counter)).toBe('unsupportedVenue');
    expect(getNews()).not.toHaveBeenCalled();
  });

  it.each([
    ['is not linked', {...trading212, marketDataAccountId: null}, alpaca],
    ['belongs to another owner', trading212, {...alpaca, userId: 'telegram:99'}],
  ])('is unavailable when the Alpaca account %s', async (_reason, account, source) => {
    expect(await newsFor([account, source])).toBe('unavailable');
    expect(getNews()).not.toHaveBeenCalled();
  });

  it('gives up after five seconds, so a hanging lookup does not hold back the stop alert', async () => {
    const deadline = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal);
    getNews().mockImplementation(
      (_params, signal) =>
        new Promise((_resolve, reject) => signal?.addEventListener('abort', () => reject(new Error('aborted'))))
    );

    const news = newsFor([alpaca]);
    deadline.abort();

    expect(await news).toBe('unavailable');
    expect(timeout).toHaveBeenCalledWith(5_000);
  });
});
