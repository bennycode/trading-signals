import type {Candle, CandleImportRequest} from '../Broker.js';
import type {TradingPair} from '../TradingPair.js';
import {AlpacaBrokerMapper} from './AlpacaBrokerMapper.js';
import {AlpacaAPI} from './api/AlpacaAPI.js';
import {createAlpacaSymbol} from './alpacaSymbol.js';

/** Requests historical bars, on the best stock feed the account is entitled to. */
export class AlpacaBars {
  /**
   * Calendar time the window spans per bar asked for, since the endpoint takes a window and not a
   * number of bars. A daily bar costs about 1.45 calendar days (252 trading days in 365), and the
   * surplus covers holiday clusters; the extra bars are trimmed off. Calibrated for daily bars: an
   * intraday interval has a session sitting inside a whole day, so its window comes back short.
   */
  static readonly #CALENDAR_SPAN_PER_BAR = 1.7;

  readonly #alpacaAPI: AlpacaAPI;
  #stockFeed: Promise<'iex' | 'sip'> | undefined;

  constructor(alpacaAPI: AlpacaAPI) {
    this.#alpacaAPI = alpacaAPI;
  }

  /*
   * Latest endpoints fall back to IEX without a SIP subscription, but historical bars default to SIP
   * for every account and refuse its last 15 minutes to a free plan, and a stream URL has to name a
   * feed anyway. So the entitlement is probed once: asking a latest endpoint for SIP fails without
   * the subscription. Anything else going wrong also falls back to IEX, which every account can use.
   */
  async resolveStockFeed(symbol: string) {
    this.#stockFeed ??= this.#alpacaAPI
      .getStockBarsLatest({feed: 'sip', symbols: symbol})
      .then((): 'sip' => 'sip')
      .catch((): 'iex' => 'iex');
    return this.#stockFeed;
  }

  getLatest(symbol: string, isCrypto: boolean) {
    return isCrypto
      ? this.#alpacaAPI.getCryptoBarsLatest({symbols: symbol})
      : this.#alpacaAPI.getStockBarsLatest({symbols: symbol});
  }

  getPage(
    pair: TradingPair,
    {isCrypto, pageToken, request}: {isCrypto: boolean; pageToken: string | undefined; request: CandleImportRequest}
  ) {
    return isCrypto ? this.#fetchCryptoBars(pair, request, pageToken) : this.#fetchStockBars(pair, request, pageToken);
  }

  #fetchCryptoBars(pair: TradingPair, request: CandleImportRequest, pageToken: string | undefined) {
    return this.#alpacaAPI.getCryptoBars({
      end: request.startTimeLastCandle,
      limit: 10_000,
      page_token: pageToken,
      start: request.startTimeFirstCandle,
      symbols: createAlpacaSymbol(pair, true),
      timeframe: AlpacaBrokerMapper.mapInterval(request.intervalInMillis),
    });
  }

  async #fetchStockBars(pair: TradingPair, request: CandleImportRequest, pageToken: string | undefined) {
    if (pair.counter !== 'USD') {
      throw new Error(`Cannot use "${pair.counter}". Stock "${pair.base}" can only be traded in USD on Alpaca.`);
    }
    const symbol = createAlpacaSymbol(pair, false);
    return this.#alpacaAPI.getStockBars({
      adjustment: AlpacaAPI.CONTINUOUS_PRICE_ADJUSTMENT,
      end: request.startTimeLastCandle,
      feed: await this.resolveStockFeed(symbol),
      limit: 10_000,
      page_token: pageToken,
      start: request.startTimeFirstCandle,
      symbols: symbol,
      timeframe: AlpacaBrokerMapper.mapInterval(request.intervalInMillis),
    });
  }

  /** Every pair's bars in one paged request, still including the one being formed. */
  async getForPairs(
    byPair: ReadonlyMap<string, TradingPair>,
    {count, feedSymbol, intervalInMillis}: {count: number; feedSymbol: string; intervalInMillis: number}
  ): Promise<Map<string, Candle[]>> {
    const feed = await this.resolveStockFeed(feedSymbol);
    const end = new Date();
    /*
     * A window rather than a bar count, because `limit` caps a page across all symbols and cannot
     * mean "the newest `count` of each". Every symbol goes in one request: there is no symbol cap,
     * so splitting the list only wastes a partial page at each seam.
     */
    const start = new Date(end.getTime() - count * intervalInMillis * AlpacaBars.#CALENDAR_SPAN_PER_BAR);
    const bySymbol = new Map<string, Candle[]>();
    let pageToken: string | undefined;

    do {
      const response = await this.#alpacaAPI.getStockBars({
        adjustment: AlpacaAPI.CONTINUOUS_PRICE_ADJUSTMENT,
        end: end.toISOString(),
        feed,
        limit: 10_000,
        ...(pageToken === undefined ? {} : {page_token: pageToken}),
        start: start.toISOString(),
        symbols: [...byPair.keys()].join(','),
        timeframe: AlpacaBrokerMapper.mapInterval(intervalInMillis),
      });

      for (const [symbol, bars] of Object.entries(response.bars)) {
        const pair = byPair.get(symbol);
        if (pair) {
          const key = pair.asString('/');
          bySymbol.set(key, [
            ...(bySymbol.get(key) ?? []),
            ...bars.map(bar => AlpacaBrokerMapper.toCandle(bar, pair, intervalInMillis)),
          ]);
        }
      }
      pageToken = response.next_page_token ?? undefined;
    } while (pageToken);

    return bySymbol;
  }
}
