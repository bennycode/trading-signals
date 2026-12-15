import {describe, expect, it, vi} from 'vitest';
import {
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
import {
  STOP_NEWS_LIMIT,
  STOP_NEWS_LOOKBACK_DAYS,
  STOP_NEWS_TIMEOUT_MS,
  fetchStopNews,
  resolveAlpacaAccount,
  usEquityNewsSymbol,
  type NewsClient,
} from './stopNews.js';

vi.mock(import('../logger.js'), () => ({
  logger: {debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn()} as unknown as typeof logger,
}));

function makeAccount(overrides: Partial<AccountAttributes> = {}): AccountAttributes {
  return {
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
    ...overrides,
  };
}

function makeFill(overrides: Partial<Fill> = {}): Fill {
  return {
    created_at: '2026-10-30T15:00:00.000Z',
    fee: '0',
    feeAsset: 'USD',
    order_id: 'order-1',
    orderType: OrderType.STOP,
    pair: new TradingPair('NET', 'USD'),
    position: OrderPosition.LONG,
    price: '338.10',
    side: OrderSide.SELL,
    size: '37.29',
    ...overrides,
  };
}

describe('usEquityNewsSymbol', () => {
  it('returns the bare ticker for US equities and class shares', () => {
    expect(usEquityNewsSymbol(new TradingPair('NET', 'USD'))).toBe('NET');
    expect(usEquityNewsSymbol(new TradingPair('BRK.B', 'USD'))).toBe('BRK.B');
    expect(
      usEquityNewsSymbol(new TradingPair('USD_US_EQ', 'USD')),
      'US listings kept under their Trading212 suffix strip _US_EQ'
    ).toBe('USD');
    expect(usEquityNewsSymbol(new TradingPair('BRK_B_US_EQ', 'USD'))).toBe('BRK.B');
  });

  it('returns undefined for non-US listings so empty results are not mistaken for quiet news', () => {
    expect(usEquityNewsSymbol(new TradingPair('SAP', 'EUR')), 'Xetra listing in EUR').toBeUndefined();
    expect(usEquityNewsSymbol(new TradingPair('RR', 'GBX')), 'London listing in GBX').toBeUndefined();
    expect(usEquityNewsSymbol(new TradingPair('SHOP_CA_EQ', 'CAD')), 'Toronto listing in CAD').toBeUndefined();
    expect(
      usEquityNewsSymbol(new TradingPair('CYBRl_EQ', 'USD')),
      'London ETF quoted in USD keeps its non-US suffix'
    ).toBeUndefined();
  });
});

describe('resolveAlpacaAccount', () => {
  it('uses an Alpaca account directly', () => {
    const alpaca = makeAccount({id: 1});
    expect(resolveAlpacaAccount(alpaca, [alpaca])).toBe(alpaca);
  });

  it('follows marketDataAccountId to the same owner Alpaca account for Trading212', () => {
    const alpaca = makeAccount({id: 1, userId: 'telegram:42'});
    const trading212 = makeAccount({
      exchange: Trading212Broker.NAME,
      id: 2,
      marketDataAccountId: 1,
      name: 't212-live',
      userId: 'telegram:42',
    });
    expect(resolveAlpacaAccount(trading212, [alpaca, trading212])).toBe(alpaca);
  });

  it('refuses a market-data account owned by another user or on a non-Alpaca broker', () => {
    const otherUsersAlpaca = makeAccount({id: 1, userId: 'telegram:99'});
    const trading212 = makeAccount({
      exchange: Trading212Broker.NAME,
      id: 2,
      marketDataAccountId: 1,
      userId: 'telegram:42',
    });
    expect(resolveAlpacaAccount(trading212, [otherUsersAlpaca, trading212])).toBeUndefined();
  });
});

describe('fetchStopNews', () => {
  it('queries Alpaca news for the preceding lookback window and returns found headlines', async () => {
    const alpaca = makeAccount({id: 1});
    const trading212 = makeAccount({
      exchange: Trading212Broker.NAME,
      id: 2,
      marketDataAccountId: 1,
      name: 't212-live',
    });
    const getNews = vi.fn<NewsClient['getNews']>().mockResolvedValue({
      news: [
        {
          author: 'Benzinga Newsdesk',
          created_at: '2026-10-30T14:02:11Z',
          headline: 'Cloudflare Shares Move Lower After Guidance',
          id: 101,
          source: 'benzinga',
          summary: 'Summary text',
          symbols: ['NET'],
          updated_at: '2026-10-30T14:02:11Z',
          url: 'https://example.com/news/101',
        },
      ],
      next_page_token: null,
    });
    const usedAccounts: number[] = [];

    const result = await fetchStopNews({
      account: trading212,
      accounts: [alpaca, trading212],
      clientOf: source => {
        usedAccounts.push(source.id);
        return {getNews};
      },
      fill: makeFill(),
    });

    expect(usedAccounts, 'Trading212 accounts query news through their linked Alpaca data account').toEqual([1]);
    expect(getNews).toHaveBeenCalledWith(
      {
        exclude_contentless: true,
        limit: STOP_NEWS_LIMIT,
        start: '2026-10-27T15:00:00.000Z',
        symbols: 'NET',
      },
      expect.any(AbortSignal)
    );
    expect(result).toEqual({
      articles: [
        {
          createdAt: '2026-10-30T14:02:11Z',
          headline: 'Cloudflare Shares Move Lower After Guidance',
          source: 'benzinga',
          url: 'https://example.com/news/101',
        },
      ],
      kind: 'found',
      lookbackDays: STOP_NEWS_LOOKBACK_DAYS,
    });
  });

  it('keeps a headline whose article carries no link', async () => {
    const alpaca = makeAccount({id: 1});
    const getNews = vi.fn<NewsClient['getNews']>().mockResolvedValue({
      news: [
        {
          author: '',
          created_at: '2026-10-30T14:02:11Z',
          headline: 'Cloudflare Shares Move Lower After Guidance',
          id: 101,
          source: 'benzinga',
          summary: 'Summary text',
          symbols: ['NET'],
          updated_at: '2026-10-30T14:02:11Z',
          url: null,
        },
      ],
      next_page_token: null,
    });

    const result = await fetchStopNews({
      account: alpaca,
      accounts: [alpaca],
      clientOf: () => ({getNews}),
      fill: makeFill(),
    });

    expect(result, 'a linkless article still carries the headline that explains the exit').toEqual({
      articles: [
        {
          createdAt: '2026-10-30T14:02:11Z',
          headline: 'Cloudflare Shares Move Lower After Guidance',
          source: 'benzinga',
          url: '',
        },
      ],
      kind: 'found',
      lookbackDays: STOP_NEWS_LOOKBACK_DAYS,
    });
  });

  it('gives up on its deadline so a hanging lookup never delays the stop alert', async () => {
    const alpaca = makeAccount({id: 1});
    const getNews = vi.fn<NewsClient['getNews']>().mockImplementation(
      async (_params, signal) =>
        new Promise((_resolve, reject) => {
          signal?.addEventListener('abort', () => reject(new Error('aborted')));
        })
    );

    const result = await fetchStopNews({
      account: alpaca,
      accounts: [alpaca],
      clientOf: () => ({getNews}),
      fill: makeFill(),
      timeoutMs: 1,
    });

    expect(result, 'a lookup that never answers is abandoned rather than held on to').toEqual({
      kind: 'unavailable',
    });
    expect(STOP_NEWS_TIMEOUT_MS, 'the default deadline stays well under a minute').toBeLessThan(30_000);
  });

  it('returns an explicit empty result when Alpaca has no headlines for the US symbol', async () => {
    const alpaca = makeAccount({id: 1});
    const getNews = vi.fn<NewsClient['getNews']>().mockResolvedValue({news: [], next_page_token: null});

    const result = await fetchStopNews({
      account: alpaca,
      accounts: [alpaca],
      clientOf: () => ({getNews}),
      fill: makeFill(),
    });

    expect(result).toEqual({kind: 'empty', lookbackDays: STOP_NEWS_LOOKBACK_DAYS});
  });

  it('reports unsupportedVenue without calling Alpaca for a non-US listing such as Xetra', async () => {
    const alpaca = makeAccount({id: 1});
    const getNews = vi.fn<NewsClient['getNews']>();

    const result = await fetchStopNews({
      account: alpaca,
      accounts: [alpaca],
      clientOf: () => ({getNews}),
      fill: makeFill({pair: new TradingPair('SAP', 'EUR')}),
    });

    expect(result).toEqual({kind: 'unsupportedVenue'});
    expect(getNews, 'unsupported venues must not query Alpaca and misread [] as quiet tape').not.toHaveBeenCalled();
  });

  it('returns unavailable when no Alpaca credentials are linked or when the news request fails', async () => {
    const unlinked = makeAccount({exchange: Trading212Broker.NAME, id: 2, marketDataAccountId: null});
    expect(
      await fetchStopNews({
        account: unlinked,
        accounts: [unlinked],
        fill: makeFill(),
      })
    ).toEqual({kind: 'unavailable'});

    const alpaca = makeAccount({id: 1});
    const getNews = vi.fn<NewsClient['getNews']>().mockRejectedValue(new Error('network down'));
    expect(
      await fetchStopNews({
        account: alpaca,
        accounts: [alpaca],
        clientOf: () => ({getNews}),
        fill: makeFill(),
      }),
      'a news outage degrades to unavailable instead of rejecting the stop alert'
    ).toEqual({kind: 'unavailable'});
  });
});
