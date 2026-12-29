import {Broker} from './Broker.js';
import type {Candle, CandleImportRequest, Fill} from './Broker.js';
import type {CandleFeed, MarketDataSource} from './MarketDataSource.js';
import type {
  LimitOrderOptions,
  MarketOrderOptions,
  OrderOptions,
  PendingLimitOrder,
  PendingMarketOrder,
  PendingOrder,
  PendingStopLimitOrder,
  PendingStopOrder,
  StopLimitOrderOptions,
  StopOrderOptions,
} from './orderTypes.js';
import type {TradingPair} from './TradingPair.js';
import {WatchTopics} from './WatchTopics.js';

/** A broker that trades on a real venue and leaves candles to a {@link MarketDataSource}. */
export abstract class VenueBroker extends Broker implements CandleFeed {
  protected readonly marketData: MarketDataSource;
  protected readonly topics = new WatchTopics(this);

  constructor(loggerName: string, marketData: MarketDataSource) {
    super(loggerName);
    this.marketData = marketData;
  }

  /** The pair as the data source names it, for a venue whose own names differ. */
  protected async marketPair(pair: TradingPair): Promise<TradingPair> {
    return pair;
  }

  async getCandles(pair: TradingPair, request: CandleImportRequest): Promise<Candle[]> {
    return this.marketData.getCandles(await this.marketPair(pair), request);
  }

  async getLatestCandle(pair: TradingPair, intervalInMillis: number): Promise<Candle> {
    return this.marketData.getLatestCandle(await this.marketPair(pair), intervalInMillis);
  }

  async getRecentCandles(pair: TradingPair, count: number, intervalInMillis: number): Promise<Candle[]> {
    return this.marketData.getRecentCandles(await this.marketPair(pair), count, intervalInMillis);
  }

  /** Keyed by the pairs asked for, not by the names the data source was asked with. */
  async getRecentCandlesForPairs(
    pairs: readonly TradingPair[],
    count: number,
    intervalInMillis: number
  ): Promise<Map<string, Candle[]>> {
    const marketPairs = await Promise.all(pairs.map(pair => this.marketPair(pair)));
    const candles = await this.marketData.getRecentCandlesForPairs(marketPairs, count, intervalInMillis);
    return new Map(
      pairs
        .map((pair, index) => [pair.asString('/'), candles.get(marketPairs[index]?.asString('/') ?? '')] as const)
        .filter((entry): entry is [string, Candle[]] => entry[1] !== undefined)
    );
  }

  async watchCandles(pair: TradingPair, intervalInMillis: number, openTimeInISO: string): Promise<string> {
    const signal = this.topics.signal;
    const marketPair = await this.marketPair(pair);
    const topicId = await this.marketData.watchCandles(marketPair, intervalInMillis, openTimeInISO, signal);
    if (signal.aborted) {
      this.marketData.unwatchCandles(topicId);
      signal.throwIfAborted();
    }
    // Re-emit on this instance so callers only ever listen to the broker they were handed.
    const listener = (candle: unknown) => this.emit(topicId, candle);
    this.marketData.on(topicId, listener);
    return this.topics.add(topicId, () => {
      this.marketData.unwatchCandles(topicId);
      this.marketData.off(topicId, listener);
    });
  }

  unwatchCandles(topicId: string): void {
    this.topics.unwatch(topicId);
  }

  unwatchOrders(topicId: string): void {
    this.topics.unwatch(topicId);
  }

  /** Release just this broker's watches, including the ones delegated to a shared data source. */
  disconnect(): void {
    this.topics.disconnect();
  }

  async getFillByOrderId(pair: TradingPair, orderId: string): Promise<Fill | undefined> {
    const fills = await this.getFills(pair);
    return fills.find(fill => fill.order_id === orderId);
  }

  /** Sends an order of any type. The pending order it returns has the type of its options. */
  protected abstract submitOrder(pair: TradingPair, options: OrderOptions): Promise<PendingOrder>;

  protected override async placeOrder(pair: TradingPair, options: LimitOrderOptions): Promise<PendingLimitOrder>;
  protected override async placeOrder(pair: TradingPair, options: MarketOrderOptions): Promise<PendingMarketOrder>;
  protected override async placeOrder(pair: TradingPair, options: StopOrderOptions): Promise<PendingStopOrder>;
  protected override async placeOrder(
    pair: TradingPair,
    options: StopLimitOrderOptions
  ): Promise<PendingStopLimitOrder>;
  protected override async placeOrder(pair: TradingPair, options: OrderOptions): Promise<PendingOrder> {
    return this.submitOrder(pair, options);
  }
}
