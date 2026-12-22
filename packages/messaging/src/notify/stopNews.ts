import {AlpacaAPI, AlpacaBroker, type Fill, type NewsArticle, type TradingPair} from '@typedtrader/exchange';
import type {AccountAttributes} from '../database/models/Account.js';
import {logger} from '../logger.js';

export const STOP_NEWS_LOOKBACK_DAYS = 3;

/**
 * Background for a filled stop, not an explanation of it. No articles means a quiet tape, which is kept
 * apart from a listing Alpaca does not cover and from a lookup that could not be made.
 */
export type StopNews = readonly NewsArticle[] | 'unsupportedVenue' | 'unavailable';

/** Alpaca answers for a listing it does not cover with an empty list, which would pass for a quiet tape. */
function usEquitySymbol({base, counter}: TradingPair): string | undefined {
  // Trading212 tickers that could not be shortened keep their venue, e.g. `BRK_B_US_EQ` or `CYBRl_EQ`.
  const symbol = base.endsWith('_US_EQ') ? base.slice(0, -'_US_EQ'.length).replaceAll('_', '.') : base;
  return counter === 'USD' && !symbol.includes('_') ? symbol : undefined;
}

/** Never rejects, so that a news outage cannot keep the stop fill from being reported. */
export async function fetchStopNews(
  account: AccountAttributes,
  accounts: readonly AccountAttributes[],
  fill: Fill
): Promise<StopNews> {
  const symbols = usEquitySymbol(fill.pair);
  if (symbols === undefined) {
    return 'unsupportedVenue';
  }

  // Trading212 has no feed of its own and links to an Alpaca account of the same owner.
  const source = accounts.find(
    ({exchange, id, userId}) =>
      id === (account.marketDataAccountId ?? account.id) && userId === account.userId && exchange === AlpacaBroker.NAME
  );
  if (!source) {
    return 'unavailable';
  }

  try {
    const start = new Date(fill.created_at);
    start.setUTCDate(start.getUTCDate() - STOP_NEWS_LOOKBACK_DAYS);
    const api = new AlpacaAPI({apiKey: source.apiKey, apiSecret: source.apiSecret, usePaperTrading: source.isPaper});
    const {news} = await api.getNews(
      {exclude_contentless: true, limit: 5, start: start.toISOString(), symbols},
      // The client retries a failing request for minutes, which would hold the alert back.
      AbortSignal.timeout(5_000)
    );
    return news;
  } catch (error) {
    logger.warn({accountId: account.id, err: error, symbols}, 'Fetching news for stop fill failed');
    return 'unavailable';
  }
}
