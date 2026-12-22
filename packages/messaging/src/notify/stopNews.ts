import {setTimeout} from 'node:timers/promises';
import type {NewsArticle, NewsSource} from '@typedtrader/exchange';
import {logger} from '../logger.js';
import type {Notifier, TradeEvent} from './Notifier.js';

export const STOP_NEWS_LOOKBACK_DAYS = 3;

/**
 * Background for a filled stop, not an explanation of it. No articles means a quiet tape, which is kept
 * apart from a listing the source does not cover and from a lookup that could not be made.
 */
export type StopNews = readonly NewsArticle[] | 'notCovered' | 'unavailable';

type NewsSourceOf = (userId: string, accountId: number) => NewsSource | undefined;

/** A source may retry for minutes, which would hold back the alert. */
async function deadline(): Promise<never> {
  await setTimeout(5_000, undefined, {ref: false});
  throw new Error('The news source did not answer in time');
}

async function fetchStopNews({accountId, fill, userId}: TradeEvent, newsSourceOf: NewsSourceOf): Promise<StopNews> {
  try {
    const source = newsSourceOf(userId, accountId);
    if (!source) {
      return 'unavailable';
    }
    // Counted from now, since Alpaca dates a fill by when its stop was placed, which can be weeks ago.
    const start = new Date();
    start.setUTCDate(start.getUTCDate() - STOP_NEWS_LOOKBACK_DAYS);
    const request = {limit: 5, startTimeInISO: start.toISOString()};
    return (await Promise.race([source.getNews(fill.pair, request), deadline()])) ?? 'notCovered';
  } catch (error) {
    logger.warn({accountId, err: error, pair: fill.pair.toString()}, 'Fetching news for stop fill failed');
    return 'unavailable';
  }
}

/** Looks up the news before the notifier tells of the event. A failed lookup never keeps it from telling. */
export const withStopNews = (notifier: Notifier, newsSourceOf: NewsSourceOf): Notifier => ({
  notify: async event => notifier.notify({...event, news: await fetchStopNews(event, newsSourceOf)}),
});
