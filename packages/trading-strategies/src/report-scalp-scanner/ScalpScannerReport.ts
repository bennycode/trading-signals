import {z} from 'zod';
import {AlpacaAPI, type Bar} from '@typedtrader/exchange';
import {Report} from '../report/Report.js';
import {SP500_TICKERS} from '../util/sp500Tickers.js';
import {ER_THRESHOLD} from '../strategy-scalp/scalp.js';
import {fetchUsEquityNames} from '../util/formatSymbolWithName.js';
import {formatScalpScan} from './formatScalpScan.js';
import {type ScanResult, aggregateToDailyBars, scanSymbol} from './scanSymbol.js';

export const ScalpScannerSchema = z.object({
  /** ER threshold below which a stock is considered scalp-friendly (default: 0.4) */
  erThreshold: z.number().positive().optional().default(ER_THRESHOLD),
  /** Number of trading days to analyze (default: 60, ~3 months) */
  lookbackDays: z.number().int().positive().optional().default(60),
  /** Stock symbols to scan (defaults to S&P 500) */
  symbols: z.array(z.string()).optional(),
});

export type ScalpScannerConfig = z.infer<typeof ScalpScannerSchema>;

const BATCH_SIZE = 1000;

export class ScalpScannerReport extends Report<ScalpScannerConfig> {
  static override NAME = '@typedtrader/report-scalp-scanner';

  readonly #api: AlpacaAPI;

  constructor(config: ScalpScannerConfig, api: AlpacaAPI) {
    super(config);
    this.#api = api;
  }

  async run() {
    const symbols = this.config.symbols ?? SP500_TICKERS;
    const end = new Date();
    // Fetch extra calendar days to account for weekends/holidays
    const start = new Date(end.getTime() - this.config.lookbackDays * 1.5 * 86_400_000);

    const [allBars, names] = await Promise.all([
      this.#fetchAllBars(symbols, start, end),
      fetchUsEquityNames(this.#api),
    ]);
    const results: ScanResult[] = [];

    for (const symbol of symbols) {
      const bars = allBars.get(symbol);
      if (!bars || bars.length === 0) {
        continue;
      }

      /*
       * Trim to the most recent `lookbackDays` trading days so the analysis window
       * matches the documented behavior regardless of weekends/holidays.
       */
      const allDaily = aggregateToDailyBars(bars);
      const daily = allDaily.slice(-this.config.lookbackDays);
      if (daily.length < 14) {
        continue;
      }

      results.push(scanSymbol(symbol, daily, start));
    }

    const scalpFriendly = results.filter(r => r.er < this.config.erThreshold).sort((a, b) => a.er - b.er);

    const trending = results.filter(r => r.er >= this.config.erThreshold).sort((a, b) => b.er - a.er);

    return formatScalpScan({config: this.config, names, scalpFriendly, total: results.length, trending});
  }

  async #fetchAllBars(symbols: string[], start: Date, end: Date): Promise<Map<string, Bar[]>> {
    const allBars = new Map<string, Bar[]>();

    // Batch symbols to avoid URL length limits
    for (let i = 0; i < symbols.length; i += BATCH_SIZE) {
      const batch = symbols.slice(i, i + BATCH_SIZE);
      const batchBars = await this.#fetchBarsForSymbols(batch, start, end);

      for (const [symbol, bars] of batchBars) {
        allBars.set(symbol, bars);
      }
    }

    return allBars;
  }

  async #fetchBarsForSymbols(symbols: string[], start: Date, end: Date): Promise<Map<string, Bar[]>> {
    const result = new Map<string, Bar[]>();
    let pageToken: string | undefined;

    do {
      const response = await this.#api.getStockBars({
        adjustment: AlpacaAPI.CONTINUOUS_PRICE_ADJUSTMENT,
        end: end.toISOString(),
        feed: 'iex',
        limit: 10_000,
        ...(pageToken === undefined ? {} : {page_token: pageToken}),
        start: start.toISOString(),
        symbols: symbols.join(','),
        timeframe: '1Day',
      });

      for (const [symbol, symbolBars] of Object.entries(response.bars)) {
        const existing = result.get(symbol) ?? [];
        existing.push(...symbolBars);
        result.set(symbol, existing);
      }

      pageToken = response.next_page_token ?? undefined;
    } while (pageToken);

    return result;
  }
}
