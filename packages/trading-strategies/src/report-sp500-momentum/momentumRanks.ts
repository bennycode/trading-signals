import {createHash} from 'node:crypto';
import {SP500_TICKERS} from '../util/sp500Tickers.js';

interface MomentumResult {
  ticker: string;
  priceNow: number;
  price12MonthsAgo: number;
  returnPct: number;
}

export interface RankedMomentum extends MomentumResult {
  /** 1-based position in the current full ranking. */
  rank: number;
  /**
   * Movement versus last month's ranking: positive means the stock climbed toward #1, negative
   * means it slipped. `null` when it wasn't ranked last month (no comparable price), shown as "new".
   */
  rankDelta: number | null;
}

/** Ranks every ticker with a usable price pair by its window return, best first. */
export function rankByMomentum(endPrices: Map<string, number>, startPrices: Map<string, number>): MomentumResult[] {
  const results: MomentumResult[] = [];
  for (const ticker of SP500_TICKERS) {
    const priceNow = endPrices.get(ticker);
    const priceThen = startPrices.get(ticker);
    if (priceNow != null && priceThen != null && priceThen > 0) {
      results.push({
        price12MonthsAgo: priceThen,
        priceNow,
        returnPct: ((priceNow - priceThen) / priceThen) * 100,
        ticker,
      });
    }
  }
  results.sort((a, b) => b.returnPct - a.returnPct);
  return results;
}

/**
 * Stable fingerprint of a ranking, built from the raw ranked data — the ordered tickers and the
 * prices that produced them — never from the rendered message. Two runs over the same formation
 * window hash identically, so an unchanged fingerprint from one day to the next means the ranking
 * did not move; editing the footer, the disclaimer, or any formatting leaves it untouched.
 */
export function hashMomentumRanking(ranked: MomentumResult[]) {
  const canonical = ranked.map(result => `${result.ticker}:${result.priceNow}:${result.price12MonthsAgo}`).join('|');
  return createHash('sha256').update(canonical).digest('hex').slice(0, 12);
}

/** Annotates the current ranking with each ticker's rank movement against the previous month's ranking. */
export function withRankDeltas(current: MomentumResult[], previous: MomentumResult[]): RankedMomentum[] {
  const previousRank = new Map<string, number>();
  previous.forEach((result, index) => previousRank.set(result.ticker, index + 1));
  return current.map((result, index) => {
    const rank = index + 1;
    const priorRank = previousRank.get(result.ticker);
    return {...result, rank, rankDelta: priorRank === undefined ? null : priorRank - rank};
  });
}

/**
 * Arrow for the rank column, pointing the way the row moved *within its own table* since last month:
 * `▲` rose, `▼` fell, `★` new entry, empty when unchanged. Pass `invert` for the losers table — its
 * worst-first numbering runs opposite to the overall ranking, so a stock that got worse rises in it.
 */
export function rankDeltaIcon(rankDelta: number | null, invert = false) {
  if (rankDelta === null) {
    return '★';
  }
  if (rankDelta === 0) {
    return '';
  }
  const roseInList = invert ? rankDelta < 0 : rankDelta > 0;
  return roseInList ? '▲' : '▼';
}
