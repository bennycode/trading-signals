import {randomUUID} from 'node:crypto';
import type {Candle, CandleImportRequest} from '../Broker.js';
import {MarketDataSource} from '../MarketDataSource.js';
import {isSessionBarForming} from '../sessionBar.js';
import type {TradingPair} from '../TradingPair.js';
import {AlpacaBars} from './AlpacaBars.js';
import {WatchTopics} from '../WatchTopics.js';
import {subscribeToBars} from './AlpacaWebSocket.js';
import {AlpacaAPI} from './api/AlpacaAPI.js';
import {readAlpacaCandles, readNewestAlpacaCandles, readRecentStockCandles} from './readAlpacaCandles.js';
import {resolveStreamSource, StreamSource} from './resolveStreamSource.js';
import {createBarForwarder} from './createBarForwarder.js';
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
  static readonly STOCK_STREAM_SOURCE_IEX = StreamSource.STOCK_IEX;
  static readonly STOCK_STREAM_SOURCE_SIP = StreamSource.STOCK_SIP;
  static readonly CRYPTO_STREAM_SOURCE = StreamSource.CRYPTO;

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
    const isCrypto = await isAlpacaCryptoSymbol(this.#alpacaAPI, pair);
    return readAlpacaCandles(this.#bars, pair, isCrypto, request);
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
    return readNewestAlpacaCandles(this.#bars, pair, isCrypto, intervalInMillis);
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
    const isForming = (candle: Candle, nowInMillis: number) => this.isForming(candle, intervalInMillis, nowInMillis);
    const found = await readRecentStockCandles(this.#bars, pairs, {count, intervalInMillis, isForming});
    const missed = pairs.filter(pair => !found.has(pair.asString('/')));
    return new Map([...found, ...(await super.getRecentCandlesForPairs(missed, count, intervalInMillis))]);
  }

  /**
   * @see https://docs.alpaca.markets/docs/real-time-stock-pricing-data#minute-bars-bars
   */
  async watchCandles(pair: TradingPair, intervalInMillis: number, openTimeInISO: string, owner?: AbortSignal) {
    const signal = owner ? AbortSignal.any([owner, this.#candleTopics.signal]) : this.#candleTopics.signal;
    const topicId = randomUUID();
    const isCrypto = await isAlpacaCryptoSymbol(this.#alpacaAPI, pair);
    const symbol = createAlpacaSymbol(pair, isCrypto);
    const source = await resolveStreamSource(this.#bars, symbol, isCrypto);
    signal.throwIfAborted();
    const forward = createBarForwarder({
      emit: candle => this.emit(topicId, candle),
      intervalInMillis,
      openTimeInISO,
      pair,
    });
    const subscription = subscribeToBars(this.#credentials, source, symbol, forward);

    return this.#candleTopics.watch(topicId, subscription, signal);
  }

  unwatchCandles(topicId: string): void {
    this.#candleTopics.unwatch(topicId);
  }

  disconnect(): void {
    this.#candleTopics.disconnect();
  }
}
