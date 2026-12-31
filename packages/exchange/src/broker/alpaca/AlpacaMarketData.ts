import {randomUUID} from 'node:crypto';
import {ms} from 'ms';
import {CandleBatcher} from '../../candle/CandleBatcher.js';
import type {Candle, CandleImportRequest} from '../Broker.js';
import {MarketDataSource} from '../MarketDataSource.js';
import {isSessionBarForming} from '../sessionBar.js';
import type {TradingPair} from '../TradingPair.js';
import {UnknownInstrumentError} from '../UnknownInstrumentError.js';
import {SimplifiedHttpError} from '../../util/SimplifiedHttpError.js';
import {AlpacaBrokerMapper} from './AlpacaBrokerMapper.js';
import {AlpacaBars} from './AlpacaBars.js';
import {WatchTopics} from '../WatchTopics.js';
import {subscribeToBars} from './AlpacaWebSocket.js';
import {AlpacaAPI} from './api/AlpacaAPI.js';
import {createAlpacaSymbol, isAlpacaCryptoSymbol} from './alpacaSymbol.js';

export interface AlpacaMarketDataOptions {
  apiKey: string;
  apiSecret: string;
  usePaperTrading: boolean;
}

/**
 * Alpaca market-data layer: historical bars (`getCandles`, `getRecentCandles`) and the
 * WebSocket-driven candle stream (`watchCandles`). Owns its subscriptions to the shared stream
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
  readonly #bars: AlpacaBars;
  readonly #credentials: AlpacaMarketDataOptions;
  readonly #candleTopics = new WatchTopics(this);

  constructor(options: AlpacaMarketDataOptions) {
    super();
    this.#alpacaAPI = new AlpacaAPI(options);
    this.#bars = new AlpacaBars(this.#alpacaAPI);
    this.#credentials = options;
  }

  async getCandles(pair: TradingPair, request: CandleImportRequest): Promise<Candle[]> {
    const candles: Candle[] = [];
    let pageToken: string | null | undefined = undefined;

    const isCrypto = await isAlpacaCryptoSymbol(this.#alpacaAPI, pair);

    do {
      const {bars, next_page_token} = await this.#bars.getPage(pair, {isCrypto, pageToken, request});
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
    // Alpaca lists US stocks only, and would answer with the US company that carries the same symbol.
    if (!isCrypto && pair.counter !== 'USD') {
      throw new UnknownInstrumentError('Alpaca', pair);
    }
    const {bars} = await this.#bars.getLatest(symbol, isCrypto).catch((error: unknown) => {
      // Refused for its spelling, like `VUAAl_EQ`. Bad credentials and rate limits have other codes.
      if (!isCrypto && error instanceof SimplifiedHttpError && error.status === 400) {
        throw new UnknownInstrumentError('Alpaca', pair, {cause: error});
      }
      throw error;
    });

    const latestBar = bars[symbol];
    if (!latestBar) {
      throw new UnknownInstrumentError('Alpaca', pair);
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
    const byPair = new Map(
      pairs.filter(pair => pair.counter === 'USD').map(pair => [createAlpacaSymbol(pair, false), pair])
    );
    const symbols = [...byPair.keys()];
    const [firstSymbol] = symbols;
    if (count <= 0 || firstSymbol === undefined) {
      return super.getRecentCandlesForPairs(pairs, count, intervalInMillis);
    }

    const bySymbol = await this.#bars.getForPairs(byPair, {count, feedSymbol: firstSymbol, intervalInMillis});

    const nowInMillis = Date.now();
    for (const [key, candles] of bySymbol) {
      const sorted = [...candles].sort((a, b) => a.openTimeInMillis - b.openTimeInMillis);
      const newest = sorted.at(-1);
      /* The endpoint serves the bar that is still being built, which no public accessor may return. */
      const closed = newest && this.isForming(newest, intervalInMillis, nowInMillis) ? sorted.slice(0, -1) : sorted;
      bySymbol.set(key, closed.slice(-count));
    }

    const missed = pairs.filter(pair => !bySymbol.has(pair.asString('/')));
    for (const [key, candles] of await super.getRecentCandlesForPairs(missed, count, intervalInMillis)) {
      bySymbol.set(key, candles);
    }

    return bySymbol;
  }

  /**
   * @see https://docs.alpaca.markets/docs/real-time-stock-pricing-data#minute-bars-bars
   */
  async watchCandles(pair: TradingPair, intervalInMillis: number, openTimeInISO: string, owner?: AbortSignal) {
    const signal = owner ? AbortSignal.any([owner, this.#candleTopics.signal]) : this.#candleTopics.signal;
    const topicId = randomUUID();
    const isCrypto = await isAlpacaCryptoSymbol(this.#alpacaAPI, pair);
    const symbol = createAlpacaSymbol(pair, isCrypto);
    const source = isCrypto
      ? AlpacaMarketData.CRYPTO_STREAM_SOURCE
      : (await this.#bars.resolveStockFeed(symbol)) === 'sip'
        ? AlpacaMarketData.STOCK_STREAM_SOURCE_SIP
        : AlpacaMarketData.STOCK_STREAM_SOURCE_IEX;
    signal.throwIfAborted();
    const cb = new CandleBatcher(intervalInMillis);
    const smallestInterval = ms('1m');

    const subscription = subscribeToBars(this.#credentials, source, symbol, message => {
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

    return this.#candleTopics.watch(topicId, subscription, signal);
  }

  unwatchCandles(topicId: string): void {
    this.#candleTopics.unwatch(topicId);
  }

  disconnect(): void {
    this.#candleTopics.disconnect();
  }
}
