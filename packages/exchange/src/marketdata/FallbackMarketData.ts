import type {Candle, CandleImportRequest} from '../broker/Broker.js';
import {MarketDataSource} from '../broker/MarketDataSource.js';
import type {TradingPair} from '../broker/TradingPair.js';

/**
 * Several market-data sources behind one: each instrument is served by the first source that knows it.
 *
 * Only a source that answers "unknown instrument" is passed over. An outage or a rate limit is thrown
 * instead, since switching then would price one instrument from two feeds, which differ in what they
 * adjust for, how late they are and which intervals they serve. For the same reason an instrument stays
 * with its source once that is found.
 *
 * All sources are asked with the same pair, so a name has to mean the same listing in each of them.
 */
export class FallbackMarketData extends MarketDataSource {
  readonly #sources: readonly [MarketDataSource, ...MarketDataSource[]];
  readonly #sourceByPair = new Map<string, Promise<MarketDataSource>>();
  readonly #topics = new Map<string, {forward: (candle: unknown) => void; source: MarketDataSource}>();

  /** Takes the sources in the order they are asked. {@link disconnect} disconnects all of them. */
  constructor(...sources: [MarketDataSource, ...MarketDataSource[]]) {
    super();
    this.#sources = sources;
  }

  async getCandles(pair: TradingPair, request: CandleImportRequest): Promise<Candle[]> {
    return (await this.#sourceOf(pair)).getCandles(pair, request);
  }

  override async getRecentCandles(pair: TradingPair, count: number, intervalInMillis: number): Promise<Candle[]> {
    return (await this.#sourceOf(pair)).getRecentCandles(pair, count, intervalInMillis);
  }

  override async getLatestCandle(pair: TradingPair, intervalInMillis: number): Promise<Candle> {
    return (await this.#sourceOf(pair)).getLatestCandle(pair, intervalInMillis);
  }

  /** The first source gets the whole list, so one that reads many symbols in one request still can. */
  override async getRecentCandlesForPairs(
    pairs: readonly TradingPair[],
    count: number,
    intervalInMillis: number
  ): Promise<Map<string, Candle[]>> {
    const [first] = this.#sources;
    const found = await first.getRecentCandlesForPairs(pairs, count, intervalInMillis);
    const missed = new Map<MarketDataSource, TradingPair[]>();

    for (const pair of pairs.filter(pair => !found.has(pair.asString('/')))) {
      // A source that cannot be asked right now leaves its instrument out, as every source does here.
      const source = await this.#sourceOf(pair).catch(() => first);
      if (source !== first) {
        missed.set(source, [...(missed.get(source) ?? []), pair]);
      }
    }
    for (const [source, itsPairs] of missed) {
      for (const [key, candles] of await source.getRecentCandlesForPairs(itsPairs, count, intervalInMillis)) {
        found.set(key, candles);
      }
    }
    return found;
  }

  async watchCandles(
    pair: TradingPair,
    intervalInMillis: number,
    openTimeInISO: string,
    signal?: AbortSignal
  ): Promise<string> {
    const source = await this.#sourceOf(pair);
    const topicId = await source.watchCandles(pair, intervalInMillis, openTimeInISO, signal);
    const forward = (candle: unknown) => this.emit(topicId, candle);
    source.on(topicId, forward);
    this.#topics.set(topicId, {forward, source});
    return topicId;
  }

  unwatchCandles(topicId: string): void {
    const topic = this.#topics.get(topicId);
    if (topic) {
      topic.source.off(topicId, topic.forward);
      topic.source.unwatchCandles(topicId);
      this.#topics.delete(topicId);
    }
    this.removeAllListeners(topicId);
  }

  disconnect(): void {
    for (const topicId of [...this.#topics.keys()]) {
      this.unwatchCandles(topicId);
    }
    this.#sourceByPair.clear();
    this.#sources.forEach(source => source.disconnect());
  }

  protected override getNewestCandles(pair: TradingPair, intervalInMillis: number): Promise<Candle[]> {
    return this.getRecentCandles(pair, 1, intervalInMillis);
  }

  #sourceOf(pair: TradingPair): Promise<MarketDataSource> {
    const key = pair.asString('/');
    let source = this.#sourceByPair.get(key);
    if (source === undefined) {
      source = this.#findSource(pair).catch((error: unknown) => {
        this.#sourceByPair.delete(key);
        throw error;
      });
      this.#sourceByPair.set(key, source);
    }
    return source;
  }

  /** The last source is not asked whether it knows the instrument: its own error says best why not. */
  async #findSource(pair: TradingPair): Promise<MarketDataSource> {
    const [first, ...others] = this.#sources;
    let candidate = first;
    for (const next of others) {
      if (await candidate.knows(pair)) {
        break;
      }
      candidate = next;
    }
    return candidate;
  }
}
