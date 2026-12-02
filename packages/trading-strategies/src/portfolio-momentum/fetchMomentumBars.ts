import {AlpacaAPI} from '@typedtrader/exchange';
import type {TriggerVenue} from '../strategy/StrategyTrigger.js';
import type {MomentumBar, MomentumConfig} from './momentumPortfolio.js';

/**
 * Daily bars for a whole universe, enough of them to rank on and to measure an average range from.
 *
 * Shared by the rebalance script and by whatever schedules it, so a live ranking is never computed
 * from a different history than the one the backtest was checked against.
 */

/** Symbols per request. Alpaca takes a comma-separated list and pages the result. */
const BATCH = 40;
const PAGE_LIMIT = 10_000;
/** Bars beyond the formation window, so Wilder's smoothing has settled before the newest one. */
const ATR_WARM_UP = 80;

export interface MomentumBarsResult {
  bySymbol: Map<string, MomentumBar[]>;
  /**
   * Every trading day seen across the universe, oldest first. Taken from the union rather than from
   * one symbol, because no single name is guaranteed a print every session and a missing day would
   * shift every positional lookup the ranking makes.
   */
  days: string[];
}

export async function fetchMomentumBars(
  api: Pick<TriggerVenue, 'getStockBars'>,
  symbols: readonly string[],
  config: Pick<MomentumConfig, 'formationDays' | 'skipDays'>,
  /** The moment the history ends at, so a replay reads what was knowable on a past day. */
  atMillis = Date.now()
): Promise<MomentumBarsResult> {
  const needed = config.formationDays + config.skipDays + ATR_WARM_UP;
  /* Calendar days rather than trading days, with room for weekends and holidays. */
  const start = new Date(atMillis - needed * 1.6 * 86_400_000).toISOString();
  const end = new Date(atMillis).toISOString();
  const bySymbol = new Map<string, MomentumBar[]>();

  for (let index = 0; index < symbols.length; index += BATCH) {
    const batch = symbols.slice(index, index + BATCH);
    let pageToken: string | undefined;

    do {
      const response = await api.getStockBars({
        adjustment: AlpacaAPI.CONTINUOUS_PRICE_ADJUSTMENT,
        end,
        feed: 'iex',
        limit: PAGE_LIMIT,
        ...(pageToken === undefined ? {} : {page_token: pageToken}),
        start,
        symbols: batch.join(','),
        timeframe: '1Day',
      });

      for (const [symbol, bars] of Object.entries(response.bars)) {
        const series = bySymbol.get(symbol) ?? [];
        for (const bar of bars) {
          series.push({close: bar.c, day: bar.t.slice(0, 10), high: bar.h, low: bar.l, open: bar.o});
        }
        bySymbol.set(symbol, series);
      }
      pageToken = response.next_page_token ?? undefined;
    } while (pageToken);
  }

  const days = [...new Set([...bySymbol.values()].flatMap(series => series.map(bar => bar.day)))].sort();
  return {bySymbol, days};
}
