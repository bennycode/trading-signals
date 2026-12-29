import {z} from 'zod';
import type {AlpacaAPI} from '@typedtrader/exchange';
import {Report} from '../report/Report.js';
import {fetchUsEquityNames} from '../util/formatSymbolWithName.js';
import {SP500_TICKERS} from '../util/sp500Tickers.js';
import {type HeatmapResult, formatHeatmap} from './formatHeatmap.js';

export const SP500HeatmapSchema = z.object({});

export type SP500HeatmapConfig = z.infer<typeof SP500HeatmapSchema>;

const BATCH_SIZE = 1000;

export class SP500HeatmapReport extends Report<SP500HeatmapConfig> {
  static override NAME = '@typedtrader/report-sp500-heatmap';

  readonly #api: AlpacaAPI;

  constructor(config: SP500HeatmapConfig, api: AlpacaAPI) {
    super(config);
    this.#api = api;
  }

  async run() {
    const [results, names] = await Promise.all([
      this.#fetchIntradayChanges(SP500_TICKERS),
      fetchUsEquityNames(this.#api),
    ]);

    results.sort((a, b) => b.changePct - a.changePct);

    return formatHeatmap(results, names);
  }

  async #fetchIntradayChanges(symbols: string[]): Promise<HeatmapResult[]> {
    const results: HeatmapResult[] = [];

    for (let i = 0; i < symbols.length; i += BATCH_SIZE) {
      const batch = symbols.slice(i, i + BATCH_SIZE);
      const response = await this.#api.getStockSnapshots({
        feed: 'iex',
        symbols: batch.join(','),
      });

      for (const [ticker, snapshot] of Object.entries(response)) {
        const price = snapshot.latestTrade?.p ?? snapshot.dailyBar?.c;
        const prevClose = snapshot.prevDailyBar?.c;
        if (price != null && prevClose != null && prevClose > 0) {
          results.push({
            changePct: ((price - prevClose) / prevClose) * 100,
            prevClose,
            price,
            ticker,
          });
        }
      }
    }

    return results;
  }
}
