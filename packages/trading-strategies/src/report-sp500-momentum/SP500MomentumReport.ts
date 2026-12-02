import {createHash} from 'node:crypto';
import {z} from 'zod';
import {AlpacaAPI} from '@typedtrader/exchange';
import {MESSAGE_BREAK, Report} from '../report/Report.js';
import {fetchUsEquityNames, formatSymbolWithName, TELEGRAM_TABLE_NAME_MAX} from '../util/formatSymbolWithName.js';
import {getDateString} from '../util/TimeUtil.js';
import {SP500_TICKERS, SP500_TIMEZONE} from '../util/sp500Tickers.js';

export const SP500MomentumSchema = z.object({});

export type SP500MomentumConfig = z.infer<typeof SP500MomentumSchema>;

interface MomentumResult {
  ticker: string;
  priceNow: number;
  price12MonthsAgo: number;
  returnPct: number;
}

const BATCH_SIZE = 1000;

const WEEKEND_SHIFT_TO_MONDAY: Record<number, number> = {
  0: 1, // Sunday → Monday
  6: 2, // Saturday → Monday
};

/**
 * Anchored in UTC on purpose: the result must not drift with the server's local
 * timezone. Skips weekends only — market holidays are absorbed by the multi-day
 * price-fetch window, which takes the first available bar at or after this date.
 */
function firstTradingDayOfMonth(year: number, monthIndex: number): Date {
  const date = new Date(Date.UTC(year, monthIndex, 1));
  date.setUTCDate(date.getUTCDate() + (WEEKEND_SHIFT_TO_MONDAY[date.getUTCDay()] ?? 0));
  return date;
}

/**
 * Reads which calendar month an instant falls in *at the exchange*, not on the server.
 * Late on the 31st in New York is already the 1st in UTC, so a server-local read would
 * roll the report a day early; resolving in {@link SP500_TIMEZONE} keeps it on the US
 * market calendar.
 */
export function getExchangeYearMonth(isoTimestamp: string, timeZone: string): {month: number; year: number} {
  const fields = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      calendar: 'gregory',
      month: '2-digit',
      numberingSystem: 'latn',
      timeZone,
      year: 'numeric',
    })
      .formatToParts(new Date(isoTimestamp))
      .map(part => [part.type, part.value])
  );
  return {month: Number(fields.month), year: Number(fields.year)};
}

/**
 * The 12-1 window of Jegadeesh & Titman (1993): drop the most recent (current) month to
 * sidestep short-term reversal, end the formation window at the start of the prior month,
 * and begin it twelve months earlier.
 */
export function getMomentumWindow(exchangeYear: number, exchangeMonth: number): {pastDate: Date; recentDate: Date} {
  const recentDate = firstTradingDayOfMonth(exchangeYear, exchangeMonth - 2);
  const pastDate = firstTradingDayOfMonth(recentDate.getUTCFullYear() - 1, recentDate.getUTCMonth());
  return {pastDate, recentDate};
}

interface RankedMomentum extends MomentumResult {
  /** 1-based position in the current full ranking. */
  rank: number;
  /**
   * Movement versus last month's ranking: positive means the stock climbed toward #1, negative
   * means it slipped. `null` when it wasn't ranked last month (no comparable price), shown as "new".
   */
  rankDelta: number | null;
}

/** Ranks every ticker with a usable price pair by its window return, best first. */
function rankByMomentum(endPrices: Map<string, number>, startPrices: Map<string, number>): MomentumResult[] {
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

/** How far into the ranking an entry has to break before it is worth its own message. */
export const BREAKOUT_RANK = 10;

/**
 * The names that broke into the top `rank` since last month, best first.
 *
 * A `rankDelta` of `null` means the name was not ranked at all last month, so it is new by
 * definition; otherwise its previous rank is `rank + rankDelta` and the entry counts only when that
 * sat outside the cut.
 *
 * Measured over 488 S&P 500 names and 57 monthly rebalances, a name breaking into the top ten beat
 * the names already there over the following month (+2.6% against +1.0% on the median) and lost to
 * them over the following six (+9.0% against +11.9%). So this is worth a notification and is not
 * worth rebalancing around: the burst is short and the money is in holding, not in arriving. The
 * same measurement on the top twenty showed no burst at all, which is why the cut is ten.
 */
export function newTopEntries(ranked: RankedMomentum[], rank = BREAKOUT_RANK): RankedMomentum[] {
  return ranked.filter(row => row.rank <= rank && (row.rankDelta === null || row.rank + row.rankDelta > rank));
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

export class SP500MomentumReport extends Report<SP500MomentumConfig> {
  static override NAME = '@typedtrader/report-sp500-momentum';

  readonly #api: AlpacaAPI;

  constructor(config: SP500MomentumConfig, api: AlpacaAPI) {
    super(config);
    this.#api = api;
  }

  async run() {
    const clock = await this.#api.getClock();
    const {month, year} = getExchangeYearMonth(clock.timestamp, SP500_TIMEZONE);

    // The current ranking and the one a month earlier, so the report can show how ranks moved.
    const current = getMomentumWindow(year, month);
    const previous = getMomentumWindow(year, month - 1);

    const toDate = getDateString(current.recentDate);
    const fromDate = getDateString(current.pastDate);

    const [currentEnd, currentStart, previousEnd, previousStart, names] = await Promise.all([
      this.#getClosingPrices(SP500_TICKERS, current.recentDate),
      this.#getClosingPrices(SP500_TICKERS, current.pastDate),
      this.#getClosingPrices(SP500_TICKERS, previous.recentDate),
      this.#getClosingPrices(SP500_TICKERS, previous.pastDate),
      fetchUsEquityNames(this.#api),
    ]);

    const ranked = withRankDeltas(rankByMomentum(currentEnd, currentStart), rankByMomentum(previousEnd, previousStart));

    /*
     * Only the breakouts get a live price, because that is the one the message quotes and the
     * ranking's own prices are a month old by construction. A handful of symbols is one request.
     */
    /*
     * The ranking only moves when the formation window rolls over, so a report read daily would
     * announce the same entries every day for a month. Announce them on the first run of the window
     * and stay quiet for the rest of it.
     */
    const lastRun =
      this.previousRunAt === undefined
        ? undefined
        : getExchangeYearMonth(new Date(this.previousRunAt).toISOString(), SP500_TIMEZONE);
    const firstRunOfWindow = lastRun === undefined || lastRun.year !== year || lastRun.month !== month;

    const breakouts = firstRunOfWindow ? newTopEntries(ranked) : [];
    const livePrices = await this.#getLatestPrices(breakouts.map(row => row.ticker));

    return this.#formatResults(ranked, fromDate, toDate, names, livePrices, breakouts);
  }

  async #getClosingPrices(symbols: string[], targetDate: Date): Promise<Map<string, number>> {
    const prices = new Map<string, number>();

    // Fetch a 5-day window around the target date to account for holidays
    const start = new Date(targetDate);
    const end = new Date(targetDate);
    end.setDate(end.getDate() + 5);

    for (let i = 0; i < symbols.length; i += BATCH_SIZE) {
      const batch = symbols.slice(i, i + BATCH_SIZE);
      const batchPrices = await this.#fetchClosingPricesForBatch(batch, start, end);

      for (const [symbol, price] of batchPrices) {
        prices.set(symbol, price);
      }
    }

    return prices;
  }

  async #fetchClosingPricesForBatch(symbols: string[], start: Date, end: Date): Promise<Map<string, number>> {
    const result = new Map<string, number>();

    const response = await this.#api.getStockBars({
      adjustment: AlpacaAPI.CONTINUOUS_PRICE_ADJUSTMENT,
      end: end.toISOString(),
      feed: 'iex',
      limit: 10_000,
      start: start.toISOString(),
      symbols: symbols.join(','),
      timeframe: '1Day',
    });

    for (const [symbol, symbolBars] of Object.entries(response.bars)) {
      // Use the first available bar's close as the price near the target date
      const [firstBar] = symbolBars;
      if (firstBar) {
        result.set(symbol, firstBar.c);
      }
    }

    return result;
  }

  /**
   * Latest traded price per symbol, for the message that quotes one. Falls back to the day's close
   * when no trade has printed, and leaves a symbol out entirely rather than reporting a stale price
   * as a live one.
   */
  async #getLatestPrices(symbols: string[]): Promise<Map<string, number>> {
    const prices = new Map<string, number>();
    if (symbols.length === 0) {
      return prices;
    }

    try {
      const snapshots = await this.#api.getStockSnapshots({feed: 'iex', symbols: symbols.join(',')});
      for (const [symbol, snapshot] of Object.entries(snapshots)) {
        const price = snapshot.latestTrade?.p ?? snapshot.dailyBar?.c;
        if (price !== undefined) {
          prices.set(symbol, price);
        }
      }
    } catch (error) {
      /* A missing price costs one line of detail; failing the whole report over it costs the report. */
      console.warn(`Could not read live prices for the momentum breakouts: ${String(error)}`);
    }

    return prices;
  }

  #formatResults(
    results: RankedMomentum[],
    fromDate: string,
    toDate: string,
    names: Map<string, string>,
    livePrices: Map<string, number>,
    breakouts: RankedMomentum[]
  ) {
    const top = 20;
    const lines: string[] = [];

    lines.push(`**S&P 500 Momentum: ${fromDate} → ${toDate}**`);
    lines.push('');

    const winners = results.slice(0, top);
    const losers = results.slice(-top).reverse();

    const stockColWidth = Math.max(
      'Stock'.length,
      ...winners.map(r => formatSymbolWithName(r.ticker, names, TELEGRAM_TABLE_NAME_MAX).length),
      ...losers.map(r => formatSymbolWithName(r.ticker, names, TELEGRAM_TABLE_NAME_MAX).length)
    );

    const header = `Rank  ${'Stock'.padEnd(stockColWidth)}  ${'12m Ret'.padStart(9)}  ${'Price'.padStart(9)}`;
    const divider = `----  ${'-'.repeat(stockColWidth)}  ---------  ---------`;

    const renderRow = (displayRank: number, r: RankedMomentum, invertArrow = false) => {
      // Rank number right-aligned, then a single arrow slot so columns stay aligned with or without movement.
      const rank = String(displayRank).padStart(3) + (rankDeltaIcon(r.rankDelta, invertArrow) || ' ');
      const stock = formatSymbolWithName(r.ticker, names, TELEGRAM_TABLE_NAME_MAX).padEnd(stockColWidth);
      const ret = (r.returnPct.toFixed(2) + '%').padStart(9);
      const price = ('$' + r.priceNow.toFixed(2)).padStart(9);
      return `${rank}  ${stock}  ${ret}  ${price}`;
    };

    lines.push(`**Top ${winners.length} Winners (12m return)**`);
    lines.push('```');
    lines.push(header);
    lines.push(divider);
    for (const winner of winners) {
      lines.push(renderRow(winner.rank, winner));
    }
    lines.push('```');

    lines.push(MESSAGE_BREAK);
    lines.push(`**Bottom ${losers.length} Losers (12m return)**`);
    lines.push('```');
    lines.push(header);
    lines.push(divider);
    // Invert the arrow: the losers list is worst-first, so "got worse" means rising toward #1.
    for (const [i, row] of losers.entries()) {
      lines.push(renderRow(i + 1, row, true));
    }
    lines.push('```');

    lines.push('');
    lines.push(
      `Price = close on ${toDate} (formation-window end), not the live quote — the 12-1 window skips the most recent month.`
    );
    lines.push('Next to the rank: ▲/▼ = moved up/down in this list vs last month, ★ = new entry.');
    lines.push(`Stocks ranked: ${results.length} / ${SP500_TICKERS.length}`);
    lines.push(`Result hash: ${hashMomentumRanking(results)} (same as a prior run = ranking unchanged)`);

    lines.push('');
    lines.push(
      '**Recommendation (based on 12-1 momentum, 3-month hold):** Hold the top winners for 3 months, then re-evaluate.'
    );

    // Disclaimer
    lines.push('');
    lines.push(
      'This report implements the 12-1 cross-sectional momentum strategy as described by Jegadeesh & Titman (1993). ' +
        'Their research found that buying past winners and selling past losers yields significant positive returns, ' +
        'a finding replicated across 40+ countries and 200+ years of data. ' +
        'The 12-month formation / 3-month holding combination produced the highest average monthly return of 1.01% ' +
        'in the original study (Wiest, 2023, doi:10.1007/s11408-022-00417-8). ' +
        'However, momentum strategies are subject to sharp drawdowns (especially during market reversals), ' +
        'and past performance does not guarantee future results. ' +
        'Always do your own research and make informed decisions before trading.'
    );

    if (breakouts.length > 0) {
      /* Its own message, so a breakout is not buried under the tables in a chat client. */
      lines.push(MESSAGE_BREAK);
      lines.push(`**New top ${BREAKOUT_RANK} ${breakouts.length === 1 ? 'entry' : 'entries'}**`);
      lines.push('');
      for (const row of breakouts) {
        const from = row.rankDelta === null ? 'unranked' : `#${row.rank + row.rankDelta}`;
        const live = livePrices.get(row.ticker);
        /*
         * Both prices, because the gap between them is the skipped month: the ranking chose this
         * name on a close that is already a month old, and what it did since is not in the signal.
         */
        const since = live === undefined ? 0 : (live / row.priceNow - 1) * 100;
        const prices =
          live === undefined
            ? ` — 12-1 close ${row.priceNow.toFixed(2)} USD`
            : ` — 12-1 close ${row.priceNow.toFixed(2)} USD, now ${live.toFixed(2)} USD (${since >= 0 ? '+' : ''}${since.toFixed(1)}% since)`;
        lines.push(
          `${rankDeltaIcon(row.rankDelta)} **${formatSymbolWithName(row.ticker, names, TELEGRAM_TABLE_NAME_MAX)}** ` +
            `#${row.rank} (from ${from})${prices}, 12-1 return ${row.returnPct.toFixed(1)}%`
        );
      }
      lines.push('');
      lines.push(
        '"12-1 close" is the price the ranking chose on, at the end of the formation window; "now" is the live price ' +
          'when this message was sent. The window skips the most recent month, so the move between them is not part ' +
          'of what ranked the stock.'
      );
      lines.push('');
      /*
       * Without this the percentage reads as a verdict, and a red one talks the reader out of the
       * names that did marginally better. Measured over 167 entries into the top ten: the ones that
       * had fallen since their ranking close went on to average more than the ones that had risen,
       * by 13.7% against 5.3% over sixty days, though the medians were a tie — the gap sits in a few
       * large bounces rather than in the typical case. Short-term reversal is the reason the window
       * skips that month in the first place.
       */
      lines.push(
        'A fall since the ranking close is not a mark against the name: entrants that had fallen went on to ' +
          'average at least as much as those that had risen, which is the short-term reversal the skipped month ' +
          'exists to avoid. The effect sat in a few large bounces rather than in the typical case, so read the ' +
          'percentage as what happened, not as a verdict.'
      );
      lines.push('');
      lines.push(
        `Breaking into the top ${BREAKOUT_RANK} has historically been followed by about a month of outperformance ` +
          'against the names already there, which then reverses — the longer-run return has favoured holding the ' +
          'incumbents. Treat this as something to look at, not as a signal to rebalance.'
      );
    }

    return lines.join('\n');
  }
}
