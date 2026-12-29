import {z} from 'zod';
import {AlpacaAPI} from '@typedtrader/exchange';
import {Report} from '../report/Report.js';
import {fetchUsEquityNames} from '../util/formatSymbolWithName.js';
import {getDateString} from '../util/TimeUtil.js';
import {SP500_TICKERS, SP500_TIMEZONE} from '../util/sp500Tickers.js';
import {getExchangeYearMonth, getMomentumWindow} from './momentumWindow.js';
import {rankByMomentum, withRankDeltas} from './momentumRanks.js';
import {formatMomentum} from './formatMomentum.js';

export const SP500MomentumSchema = z.object({});

export type SP500MomentumConfig = z.infer<typeof SP500MomentumSchema>;
const BATCH_SIZE = 1000;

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

    return formatMomentum(ranked, fromDate, toDate, names);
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
}
