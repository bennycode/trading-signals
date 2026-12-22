import {beforeEach, describe, expect, it, vi} from 'vitest';
import {
  AlpacaAPI,
  AlpacaBroker,
  OrderPosition,
  OrderSide,
  OrderType,
  Trading212Broker,
  TradingPair,
  type Fill,
} from '@typedtrader/exchange';
import type {AccountAttributes} from '../database/models/Account.js';
import type {logger} from '../logger.js';
import {fetchStopNews} from './stopNews.js';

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

const fill = (base = 'NET', counter = 'USD'): Fill => ({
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
});

describe('fetchStopNews', () => {
  const getNews = () => vi.mocked(AlpacaAPI.prototype.getNews);

  beforeEach(() => {
    vi.spyOn(AlpacaAPI.prototype, 'getNews').mockResolvedValue({news: [], next_page_token: null});
  });

  it.each([
    ['its own feed', alpaca],
    ['the Alpaca account it is linked to', trading212],
  ])('reads the three days before the fill from %s', async (_source, account) => {
    expect(await fetchStopNews(account, [alpaca, trading212], fill())).toEqual([]);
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
    await fetchStopNews(alpaca, [alpaca], fill(base));
    expect(getNews()).toHaveBeenCalledWith(expect.objectContaining({symbols}), expect.any(AbortSignal));
  });

  it.each([
    ['SAP', 'EUR'],
    ['CYBRl_EQ', 'USD'],
  ])('does not ask for %s in %s, which Alpaca does not cover', async (base, counter) => {
    expect(await fetchStopNews(alpaca, [alpaca], fill(base, counter))).toBe('unsupportedVenue');
    expect(getNews()).not.toHaveBeenCalled();
  });

  it.each([
    ['is not linked', {...trading212, marketDataAccountId: null}, alpaca],
    ['belongs to another owner', trading212, {...alpaca, userId: 'telegram:99'}],
  ])('is unavailable when the Alpaca account %s', async (_reason, account, source) => {
    expect(await fetchStopNews(account, [source, account], fill())).toBe('unavailable');
    expect(getNews()).not.toHaveBeenCalled();
  });

  it('gives up after five seconds, so a hanging lookup does not hold back the stop alert', async () => {
    const deadline = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal);
    getNews().mockImplementation(
      (_params, signal) =>
        new Promise((_resolve, reject) => signal?.addEventListener('abort', () => reject(new Error('aborted'))))
    );

    const news = fetchStopNews(alpaca, [alpaca], fill());
    deadline.abort();

    expect(await news).toBe('unavailable');
    expect(timeout).toHaveBeenCalledWith(5_000);
  });
});
