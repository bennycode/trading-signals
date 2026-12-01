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
