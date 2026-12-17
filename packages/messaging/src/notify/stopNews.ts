import {AlpacaAPI, AlpacaBroker, type Fill, type TradingPair} from '@typedtrader/exchange';
import type {AccountAttributes} from '../database/models/Account.js';
import {logger} from '../logger.js';
import type {StopNews, StopNewsHeadline} from './Notifier.js';

const ONE_DAY_IN_MS = 86_400_000;

/** Preceding window queried on a filled stop so pre-event headlines (earnings, guidance, downgrades) show up. */
export const STOP_NEWS_LOOKBACK_DAYS = 3;

/** Caps headline count so notifications stay readable in chat and email. */
export const STOP_NEWS_LIMIT = 5;

/**
 * How long the lookup may run before the stop fill is reported without it. A filled stop is the most
 * time-critical thing the system has to say, and the Alpaca client retries a failing request twenty
 * times with a growing delay, so an outage would otherwise hold the alert back for minutes.
 */
export const STOP_NEWS_TIMEOUT_MS = 5_000;

export type NewsClient = Pick<AlpacaAPI, 'getNews'>;

/**
 * The US equity ticker Alpaca's news endpoint covers, or `undefined` for non-US listings (such as
 * Xetra in EUR, London in GBX, or non-US Trading212 tickers like `CYBRl_EQ`). Asking Alpaca for an
 * uncovered listing returns an empty array that would look like a quiet tape.
 */
export function usEquityNewsSymbol(pair: TradingPair): string | undefined {
  if (pair.counter !== 'USD') {
    return undefined;
  }
  if (pair.base.endsWith('_US_EQ')) {
    return pair.base.replace(/_US_EQ$/, '').replaceAll('_', '.');
  }
  if (pair.base.includes('_')) {
    return undefined;
  }
  return pair.base;
}

/**
 * Finds the Alpaca account whose credentials can query market-data news for `account`: either the
 * account itself, or the same owner's linked `marketDataAccountId` (used by Trading212 accounts).
 */
export function resolveAlpacaAccount(
  account: AccountAttributes,
  accounts: readonly AccountAttributes[]
): AccountAttributes | undefined {
  if (account.exchange === AlpacaBroker.NAME) {
    return account;
  }
  if (account.marketDataAccountId === null || account.marketDataAccountId === undefined) {
    return undefined;
  }
  return accounts.find(
    candidate =>
      candidate.id === account.marketDataAccountId &&
      candidate.userId === account.userId &&
      candidate.exchange === AlpacaBroker.NAME
  );
}

const defaultClientOf = (account: AccountAttributes): NewsClient =>
  new AlpacaAPI({
    apiKey: account.apiKey,
    apiSecret: account.apiSecret,
    usePaperTrading: account.isPaper,
  });

function lookbackStartIso(fill: Fill, lookbackDays: number, now: () => number): string {
  const parsed = Date.parse(fill.created_at);
  const anchorMs = Number.isNaN(parsed) ? now() : parsed;
  return new Date(anchorMs - lookbackDays * ONE_DAY_IN_MS).toISOString();
}

export function unavailableStopNews(accountId: number, symbol: string, error: unknown): StopNews {
  logger.warn({accountId, err: error, symbol}, 'Fetching news for stop fill failed');
  return {kind: 'unavailable'};
}

export async function fetchStopNews(options: {
  account: AccountAttributes;
  accounts: readonly AccountAttributes[];
  clientOf?: (alpacaAccount: AccountAttributes) => NewsClient;
  fill: Fill;
  limit?: number;
  lookbackDays?: number;
  now?: () => number;
  timeoutMs?: number;
}): Promise<StopNews> {
  const {
    account,
    accounts,
    clientOf = defaultClientOf,
    fill,
    limit = STOP_NEWS_LIMIT,
    lookbackDays = STOP_NEWS_LOOKBACK_DAYS,
    now = Date.now,
    timeoutMs = STOP_NEWS_TIMEOUT_MS,
  } = options;

  const symbol = usEquityNewsSymbol(fill.pair);
  if (symbol === undefined) {
    return {kind: 'unsupportedVenue'};
  }

  const alpacaAccount = resolveAlpacaAccount(account, accounts);
  if (!alpacaAccount) {
    return {kind: 'unavailable'};
  }

  try {
    const response = await clientOf(alpacaAccount).getNews(
      {
        exclude_contentless: true,
        limit,
        start: lookbackStartIso(fill, lookbackDays, now),
        symbols: symbol,
      },
      AbortSignal.timeout(timeoutMs)
    );

    const [first, ...rest] = response.news.map((article): StopNewsHeadline => ({
      createdAt: article.created_at,
      headline: article.headline,
      source: article.source,
      // A linkless article renders as a headline without a link, which is what an empty one means here.
      url: article.url ?? '',
    }));

    if (!first) {
      return {kind: 'empty', lookbackDays};
    }

    return {articles: [first, ...rest], kind: 'found', lookbackDays};
  } catch (error) {
    return unavailableStopNews(account.id, symbol, error);
  }
}
