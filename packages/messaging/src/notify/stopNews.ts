import {AlpacaAPI, AlpacaBroker, type NewsArticle, type TradingPair} from '@typedtrader/exchange';
import {logger} from '../logger.js';
import {getAccountOrError} from '../validation/getAccountOrError.js';
import type {Notifier, TradeEvent} from './Notifier.js';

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

async function fetchStopNews({accountId, fill, userId}: TradeEvent): Promise<StopNews> {
  const symbols = usEquitySymbol(fill.pair);
  if (symbols === undefined) {
    return 'unsupportedVenue';
  }

  try {
    const account = getAccountOrError(userId, accountId);
    // Trading212 has no feed of its own and links to an Alpaca account of the same owner.
    const {apiKey, apiSecret, exchange, isPaper} =
      account.marketDataAccountId === null ? account : getAccountOrError(userId, account.marketDataAccountId);
    if (exchange !== AlpacaBroker.NAME) {
      return 'unavailable';
    }
    const start = new Date(fill.created_at);
    start.setUTCDate(start.getUTCDate() - STOP_NEWS_LOOKBACK_DAYS);
    const {news} = await new AlpacaAPI({apiKey, apiSecret, usePaperTrading: isPaper}).getNews(
      {exclude_contentless: true, limit: 5, start: start.toISOString(), symbols},
      // The client retries a failing request for minutes, which would hold the alert back.
      AbortSignal.timeout(5_000)
    );
    return news;
  } catch (error) {
    logger.warn({accountId, err: error, symbols}, 'Fetching news for stop fill failed');
    return 'unavailable';
  }
}

/** Looks up the news before the notifier tells of the event. A failed lookup never keeps it from telling. */
export const withStopNews = (notifier: Notifier): Notifier => ({
  notify: async event => notifier.notify({...event, news: await fetchStopNews(event)}),
});
