import {randomUUID} from 'node:crypto';
import {ms} from 'ms';
import {CandleBatcher} from '../../candle/CandleBatcher.js';
import type {Candle, CandleImportRequest} from '../Broker.js';
import {MarketDataSource} from '../MarketDataSource.js';
import {isSessionBarForming} from '../sessionBar.js';
import type {TradingPair} from '../TradingPair.js';
import {AlpacaBrokerMapper} from './AlpacaBrokerMapper.js';
import {alpacaWebSocket, type AlpacaConnection} from './AlpacaWebSocket.js';
import {AlpacaAPI} from './api/AlpacaAPI.js';
import type {MinuteBarMessage} from './api/schema/StreamSchema.js';
import {createAlpacaSymbol, isAlpacaCryptoSymbol} from './alpacaSymbol.js';

export interface AlpacaMarketDataOptions {
  apiKey: string;
  apiSecret: string;
  usePaperTrading: boolean;
}

/**
 * Alpaca market-data layer: historical bars (`getCandles`, `getRecentCandles`) and the
 * WebSocket-driven candle stream (`watchCandles`). Owns subscriptions to `alpacaWebSocket`
 * and aggregates the always-1-minute Alpaca bars into the requested interval via
 * `CandleBatcher`.
 *
 * Decoupled from `AlpacaBroker` (the brokerage class) so the same provider can feed any
 * broker — e.g. Trading212 paired with Alpaca data for US instruments.
 *
 * @see https://docs.alpaca.markets/docs/real-time-stock-pricing-data
 * @see https://docs.alpaca.markets/docs/real-time-crypto-pricing-data
 */
export class AlpacaMarketData extends MarketDataSource {
  /** The free plan streams the IEX exchange; Algo Trader Plus streams the consolidated SIP feed. */
  static readonly STOCK_STREAM_SOURCE_IEX = 'v2/iex';
  static readonly STOCK_STREAM_SOURCE_SIP = 'v2/sip';
  static readonly CRYPTO_STREAM_SOURCE = 'v1beta3/crypto/us';
  /**
   * Calendar time the window spans per bar asked for, since the endpoint takes a window and not a
   * number of bars. A daily bar costs about 1.45 calendar days (252 trading days in 365), and the
   * surplus covers holiday clusters; the extra bars are trimmed off. Calibrated for daily bars: an
   * intraday interval has a session sitting inside a whole day, so its window comes back short.
   */
  static readonly #CALENDAR_SPAN_PER_BAR = 1.7;

  readonly #alpacaAPI: AlpacaAPI;
  readonly #connectStream: (source: string) => Promise<AlpacaConnection>;
  readonly #candleTopics = new Map<string, {symbol: string; connectionId: string}>();
  #stockFeed: Promise<'iex' | 'sip'> | undefined;

  constructor(options: AlpacaMarketDataOptions) {
    super();
    this.#alpacaAPI = new AlpacaAPI(options);
    this.#connectStream = source => alpacaWebSocket.connect(options, source);
  }

  async getCandles(pair: TradingPair, request: CandleImportRequest): Promise<Candle[]> {
    const candles: Candle[] = [];
    let pageToken: string | null | undefined = undefined;

    const isCrypto = await isAlpacaCryptoSymbol(this.#alpacaAPI, pair);
    const fetchBars = isCrypto ? this.#fetchCryptoBars.bind(this) : this.#fetchStockBars.bind(this);

    do {
      const {bars, next_page_token} = await fetchBars(pair, request, pageToken);
      for (const symbolBars of Object.values(bars)) {
        symbolBars.forEach(bar => {
          candles.push(AlpacaBrokerMapper.toCandle(bar, pair, request.intervalInMillis));
        });
      }
      pageToken = next_page_token;
    } while (pageToken);

    return candles;
  }

  /**
   * Alpaca stamps a daily bar at midnight New York (`05:00Z`, `04:00Z` over summer), not at the
   * UTC day it covers, so the inherited `open + interval` test withheld the session that had
   * already closed until 05:00Z the next morning. A trail run in the evening then read the
   * previous session's high and banked nothing.
   *
   * @see {@link isSessionBarForming}
   */
  protected override isForming(candle: Candle, intervalInMillis: number, nowInMillis: number): boolean {
    return isSessionBarForming(candle, intervalInMillis, nowInMillis);
  }

  protected override async getNewestCandles(pair: TradingPair, intervalInMillis: number): Promise<Candle[]> {
    const isCrypto = await isAlpacaCryptoSymbol(this.#alpacaAPI, pair);
    const symbol = createAlpacaSymbol(pair, isCrypto);
    const fetchMethod = isCrypto ? this.#fetchLatestCryptoBars.bind(this) : this.#fetchLatestStockBars.bind(this);
    const {bars} = await fetchMethod(pair);

    const latestBar = bars[symbol];
    if (!latestBar) {
      throw new Error(`Alpaca returned no latest bar for "${symbol}"`);
    }

    /*
     * The bars/latest endpoint only dates the newest 1-minute bar, so the window is aligned to the
     * requested interval here. Two intervals of it rather than one: Alpaca serves the bar that is
     * still forming, and a window holding only that bar would send the caller back for another
     * request to reach the newest closed one.
     */
    const latestBarStart = new Date(latestBar.t).getTime();
    const candles = await this.getCandles(pair, {
      intervalInMillis,
      startTimeFirstCandle: new Date(latestBarStart - intervalInMillis * 2).toISOString(),
      startTimeLastCandle: new Date(latestBarStart).toISOString(),
    });

    if (candles.length === 0) {
      throw new Error(`Alpaca returned no candles for ${pair.asString('/')}.`);
    }

    return [...candles].sort((a, b) => a.openTimeInMillis - b.openTimeInMillis);
  }

  /**
   * Alpaca's bars endpoint takes a list of symbols, so an index of 490 names is 23 requests and
   * about 15 seconds, against roughly 3,400 requests and eight minutes one pair at a time.
   *
   * Only US equities go this way. A pair the stock endpoint has no bars for — a crypto pair, a
   * delisted ticker — is left to the inherited per-pair path, which knows how to tell those apart.
   * For an index of equities that fallback is empty.
   */
  override async getRecentCandlesForPairs(
    pairs: readonly TradingPair[],
    count: number,
    intervalInMillis: number
  ): Promise<Map<string, Candle[]>> {
    if (count <= 0) {
      return new Map();
    }

    const stocks = pairs.filter(pair => pair.counter === 'USD');
    const bySymbol = new Map<string, Candle[]>();
    const byPair = new Map(stocks.map(pair => [createAlpacaSymbol(pair, false), pair]));
    const feed = await this.#resolveStockFeed([...byPair.keys()][0] ?? 'SPY');
    const timeframe = AlpacaBrokerMapper.mapInterval(intervalInMillis);

    /*
     * A window of `count` intervals holds fewer than `count` candles, because nights, weekends and
     * holidays are not bars. Widening it here rather than walking backwards keeps the whole read to
     * one pass: a window that comes back short simply yields a shorter history for that symbol.
     */
    const end = new Date();
    const start = new Date(end.getTime() - count * intervalInMillis * AlpacaMarketData.#CALENDAR_SPAN_PER_BAR);
    const symbols = [...byPair.keys()].join(',');

    /*
     * Every symbol goes in one request: there is no symbol cap, and `limit` bounds a page at 10,000
     * bars across all of them, so the page token is what the read is really paced by. Splitting the
     * list into batches only wastes a partial page at each seam.
     */
    let pageToken: string | undefined;

    while (symbols.length > 0) {
      const response = await this.#alpacaAPI.getStockBars({
        adjustment: AlpacaAPI.CONTINUOUS_PRICE_ADJUSTMENT,
        end: end.toISOString(),
        feed,
        limit: 10_000,
        ...(pageToken === undefined ? {} : {page_token: pageToken}),
        start: start.toISOString(),
        symbols,
        timeframe,
      });

      for (const [symbol, bars] of Object.entries(response.bars)) {
        const pair = byPair.get(symbol);
        if (!pair) {
          continue;
        }
        const key = pair.asString('/');
        const candles = bySymbol.get(key) ?? [];
        for (const bar of bars) {
          candles.push(AlpacaBrokerMapper.toCandle(bar, pair, intervalInMillis));
        }
        bySymbol.set(key, candles);
      }

      pageToken = response.next_page_token ?? undefined;
      if (pageToken === undefined) {
        break;
      }
    }

    const nowInMillis = Date.now();
    for (const [key, candles] of bySymbol) {
      const sorted = [...candles].sort((a, b) => a.openTimeInMillis - b.openTimeInMillis);
      const newest = sorted.at(-1);
      /* The endpoint serves the bar that is still being built, which no public accessor may return. */
      const closed = newest && this.isForming(newest, intervalInMillis, nowInMillis) ? sorted.slice(0, -1) : sorted;
      bySymbol.set(key, closed.slice(-count));
    }

    const missed = pairs.filter(pair => !bySymbol.has(pair.asString('/')));
    if (missed.length > 0) {
      for (const [key, candles] of await super.getRecentCandlesForPairs(missed, count, intervalInMillis)) {
        bySymbol.set(key, candles);
      }
    }

    return bySymbol;
  }

  /**
   * @see https://docs.alpaca.markets/docs/real-time-stock-pricing-data#minute-bars-bars
   */
  async watchCandles(pair: TradingPair, intervalInMillis: number, openTimeInISO: string) {
    const topicId = randomUUID();
    const isCrypto = await isAlpacaCryptoSymbol(this.#alpacaAPI, pair);
    const symbol = createAlpacaSymbol(pair, isCrypto);
    const source = isCrypto
      ? AlpacaMarketData.CRYPTO_STREAM_SOURCE
      : (await this.#resolveStockFeed(symbol)) === 'sip'
        ? AlpacaMarketData.STOCK_STREAM_SOURCE_SIP
        : AlpacaMarketData.STOCK_STREAM_SOURCE_IEX;
    const cb = new CandleBatcher(intervalInMillis);
    const connection = await this.#connectStream(source);
    const smallestInterval = ms('1m');

    alpacaWebSocket.subscribeToBars(connection.connectionId, symbol, (message: MinuteBarMessage) => {
      const isNewer = new Date(message.t).getTime() > new Date(openTimeInISO).getTime();
      if (!isNewer) {
        return;
      }
      const candle = AlpacaBrokerMapper.toCandle(message, pair, smallestInterval);
      if (intervalInMillis === smallestInterval) {
        this.emit(topicId, candle);
        return;
      }
      const batchedCandle = cb.addToBatch(candle);
      if (batchedCandle) {
        this.emit(topicId, batchedCandle);
      }
    });

    this.#candleTopics.set(topicId, {connectionId: connection.connectionId, symbol});
    return topicId;
  }

  unwatchCandles(topicId: string): void {
    this.removeAllListeners(topicId);
    const topic = this.#candleTopics.get(topicId);
    if (topic) {
      alpacaWebSocket.unsubscribeFromBars(topic.connectionId, topic.symbol);
      this.#candleTopics.delete(topicId);
    }
  }

  disconnect(): void {
    for (const topic of this.#candleTopics.values()) {
      alpacaWebSocket.unsubscribeFromBars(topic.connectionId, topic.symbol);
    }
    this.#candleTopics.clear();
  }

  /*
   * Latest endpoints fall back to IEX without a SIP subscription, but historical bars default to SIP
   * for every account and refuse its last 15 minutes to a free plan, and a stream URL has to name a
   * feed anyway. So the entitlement is probed once: asking a latest endpoint for SIP fails without
   * the subscription. Anything else going wrong also falls back to IEX, which every account can use.
   */
  async #resolveStockFeed(symbol: string) {
    this.#stockFeed ??= this.#alpacaAPI
      .getStockBarsLatest({feed: 'sip', symbols: symbol})
      .then((): 'sip' => 'sip')
      .catch((): 'iex' => 'iex');
    return this.#stockFeed;
  }

  #fetchLatestStockBars(pair: TradingPair) {
    return this.#alpacaAPI.getStockBarsLatest({
      symbols: createAlpacaSymbol(pair, false),
    });
  }

  #fetchLatestCryptoBars(pair: TradingPair) {
    return this.#alpacaAPI.getCryptoBarsLatest({
      symbols: createAlpacaSymbol(pair, true),
    });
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
      feed: await this.#resolveStockFeed(symbol),
      limit: 10_000,
      page_token: pageToken,
      start: request.startTimeFirstCandle,
      symbols: symbol,
      timeframe: AlpacaBrokerMapper.mapInterval(request.intervalInMillis),
    });
  }
}
