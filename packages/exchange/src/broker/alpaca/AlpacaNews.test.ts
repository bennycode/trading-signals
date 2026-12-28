import {beforeEach, describe, expect, it, vi} from 'vitest';
import {AlpacaDataAPI, TradingPair} from '@typedtrader/market-data';
import {AlpacaNews} from './AlpacaNews.js';

const article = {
  author: 'Benzinga Newsdesk',
  created_at: '2026-10-30T14:02:11Z',
  headline: 'Cloudflare Announces Partner Award',
  id: 1,
  source: 'benzinga',
  summary: '',
  symbols: ['NET'],
  updated_at: '2026-10-30T14:05:00Z',
  url: null,
};

describe('AlpacaNews', {concurrent: false}, () => {
  const news = new AlpacaNews({apiKey: 'test', apiSecret: 'test', usePaperTrading: true});
  const request = {limit: 5, startTimeInISO: '2026-10-27T15:00:00.000Z'};

  beforeEach(() => {
    vi.spyOn(AlpacaDataAPI.prototype, 'getNews').mockResolvedValue({news: [article], next_page_token: null});
  });

  it.each([
    ['NET', 'NET'],
    ['BRK.B', 'BRK.B'],
    ['USD_US_EQ', 'USD'],
    ['BRK_B_US_EQ', 'BRK.B'],
  ])('finds the news on %s under %s', async (base, symbols) => {
    expect(await news.getNews(new TradingPair(base, 'USD'), request)).toEqual([
      {headline: article.headline, publishedAtInISO: article.created_at, source: 'benzinga', url: undefined},
    ]);
    expect(AlpacaDataAPI.prototype.getNews).toHaveBeenCalledWith({
      exclude_contentless: true,
      limit: 5,
      sort: 'desc',
      start: request.startTimeInISO,
      symbols,
    });
  });

  it.each([
    ['SAP', 'EUR'],
    ['CYBRl_EQ', 'USD'],
  ])('does not cover %s in %s, and does not ask Alpaca for it', async (base, counter) => {
    expect(await news.getNews(new TradingPair(base, counter), request)).toBeUndefined();
    expect(AlpacaDataAPI.prototype.getNews).not.toHaveBeenCalled();
  });
});
