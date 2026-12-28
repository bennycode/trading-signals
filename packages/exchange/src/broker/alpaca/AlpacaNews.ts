import type {TradingPair} from '@typedtrader/market-data';
import type {NewsArticle, NewsRequest, NewsSource} from '../NewsSource.js';
import type {AlpacaMarketDataOptions} from './AlpacaMarketData.js';
import {AlpacaAPI} from './api/AlpacaAPI.js';

/** Alpaca answers for a listing it does not cover with an empty list, which would pass for no news. */
function toUSEquitySymbol({base, counter}: TradingPair): string | undefined {
  // Trading212 tickers that could not be shortened keep their venue, e.g. `BRK_B_US_EQ` or `CYBRl_EQ`.
  const symbol = base.endsWith('_US_EQ') ? base.slice(0, -'_US_EQ'.length).replaceAll('_', '.') : base;
  return counter === 'USD' && !symbol.includes('_') ? symbol : undefined;
}

/**
 * News on US stocks and ETFs, included in Alpaca's free plan.
 *
 * @see https://docs.alpaca.markets/reference/news-3
 */
export class AlpacaNews implements NewsSource {
  readonly #alpacaAPI: AlpacaAPI;

  constructor(options: AlpacaMarketDataOptions) {
    this.#alpacaAPI = new AlpacaAPI(options);
  }

  async getNews(pair: TradingPair, {limit, startTimeInISO}: NewsRequest): Promise<NewsArticle[] | undefined> {
    const symbols = toUSEquitySymbol(pair);
    if (symbols === undefined) {
      return undefined;
    }
    const {news} = await this.#alpacaAPI.getNews({
      exclude_contentless: true,
      limit,
      sort: 'desc',
      start: startTimeInISO,
      symbols,
    });
    return news.map(({created_at, headline, source, url}) => ({
      headline,
      publishedAtInISO: created_at,
      source,
      url: url ?? undefined,
    }));
  }
}
