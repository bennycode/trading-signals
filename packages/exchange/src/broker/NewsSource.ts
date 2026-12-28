import type {TradingPair} from '@typedtrader/market-data';

export interface NewsArticle {
  headline: string;
  publishedAtInISO: string;
  /** Who published it, e.g. "benzinga". */
  source: string;
  url?: string | undefined;
}

export interface NewsRequest {
  limit: number;
  startTimeInISO: string;
}

/** A pluggable source of news, which can be paired with any broker, like a `MarketDataSource`. */
export interface NewsSource {
  /**
   * The latest articles about the instrument, newest first. Resolves to `undefined` for a listing the
   * source does not cover, so that an empty list always means that nothing was published.
   */
  getNews(pair: TradingPair, request: NewsRequest): Promise<NewsArticle[] | undefined>;
}
