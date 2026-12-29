import {randomUUID} from 'node:crypto';
import {ms} from 'ms';
import type {OrderOptions, PendingOrder} from '../Broker.js';
import type {MarketDataSource} from '../MarketDataSource.js';
import type {TradingPair} from '../TradingPair.js';
import {InstrumentLists} from './InstrumentLists.js';
import {placeTrading212Order} from './placeTrading212Order.js';
import {CURRENCY_CONVERSION_FEE_RATE, TRADING212_FEE_RATES} from './trading212Fees.js';
import {watchTrading212Fills} from './Trading212FillWatch.js';
import {FX_FILL_MAX_AGE_MS, FX_HISTORY_PAGES, FX_RATE_TTL_MS, FX_RATE_WAIT_MS} from './Trading212Rates.js';
import {Trading212ReadBroker} from './Trading212ReadBroker.js';

export class Trading212Broker extends Trading212ReadBroker {
  static readonly NAME = 'Trading212';
  static readonly DEFAULT_FEE_RATES = TRADING212_FEE_RATES;
  static readonly CURRENCY_CONVERSION_FEE_RATE = CURRENCY_CONVERSION_FEE_RATE;
  static readonly FX_HISTORY_PAGES = FX_HISTORY_PAGES;
  static readonly FX_RATE_TTL_MS = FX_RATE_TTL_MS;
  static readonly FX_RATE_WAIT_MS = FX_RATE_WAIT_MS;
  static readonly FX_FILL_MAX_AGE_MS = FX_FILL_MAX_AGE_MS;
  static readonly INSTRUMENTS_TTL_MS = InstrumentLists.TTL_MS;

  /**
   * Default poll interval for `watchOrders()`. Trading212 documents `/equity/history/orders`
   * as 1 req / 60s, so going faster just burns into the retry-delay window.
   */
  static readonly ORDER_POLL_INTERVAL_MS = 60_000;

  /** Names the account, so every broker on it shares one fill poll. */
  readonly #pollKey: string;

  constructor(options: {
    apiKey: string;
    apiSecret: string;
    usePaperTrading: boolean;
    /**
     * Market-data source. Required: candle methods delegate here. Trading212's public API
     * exposes no historical bars and no public WebSocket, so the data source has to come
     * from outside (e.g. `AlpacaMarketData`). Lifecycle is owned by the caller —
     * `disconnect()` on this class does not close it.
     */
    marketData: MarketDataSource;
  }) {
    super(Trading212Broker.NAME, options);
    // The secret too, so a broker with new credentials never joins a poll still asking with the old ones.
    this.#pollKey = `${this.environment}:${options.apiKey}:${options.apiSecret}`;
  }

  getName() {
    return Trading212Broker.NAME;
  }

  /**
   * Trading212 has no historical-bar endpoint, but the `Broker` contract requires a value.
   * Returning 1m matches the granularity strategies typically expect.
   */
  getSmallestInterval() {
    return ms('1m');
  }

  /** Forgets the shared instrument lists, so the next request fetches them again. */
  static forgetInstruments(): void {
    InstrumentLists.clear();
  }

  /**
   * Trading212 has no order-stream WebSocket, so this polls `/api/v0/equity/history/orders`
   * on a timer and emits any newly-`FILLED` entries since the last tick. Latency therefore
   * equals the poll interval (default 60s, matching Trading212's documented rate limit).
   *
   * The first tick takes a baseline snapshot so historical fills are not replayed.
   */
  async watchOrders(intervalInMillis: number = Trading212Broker.ORDER_POLL_INTERVAL_MS) {
    const topicId = randomUUID();
    // The names are read up front, so a key that cannot read them fails here rather than on a later poll.
    await Promise.all([this.accountInfo(), this.getSymbols()]);
    const leave = await watchTrading212Fills(
      this.#pollKey,
      {
        accountCurrency: async () => (await this.accountInfo()).currencyCode,
        api: this.api,
        intervalMs: intervalInMillis,
        // Read on every poll, so names that were unavailable when watching began are used once they are known.
        symbols: () => this.getSymbols(),
      },
      {error: error => this.emit('error', error), fill: fill => this.emit(topicId, fill)}
    );
    return this.topics.add(topicId, leave);
  }

  async cancelOrderById(_pair: TradingPair, orderId: string): Promise<void> {
    await this.api.cancelOrder(Number(orderId));
  }

  async cancelOpenOrders(pair: TradingPair): Promise<string[]> {
    const [orders, ticker] = await Promise.all([this.api.getOrders(), this.tickerOf(pair)]);
    const matching = orders.filter(order => order.ticker === ticker);
    await Promise.all(matching.map(order => this.api.cancelOrder(order.id)));
    return matching.map(order => `${order.id}`);
  }

  protected async submitOrder(pair: TradingPair, options: OrderOptions): Promise<PendingOrder> {
    if (options.sizeInCounter) {
      throw new Error('Notional (sizeInCounter) orders are not supported by the Trading212 public API.');
    }
    const instrument = (await this.getSymbols()).instrumentOf(pair);
    return placeTrading212Order(this.api, instrument, pair, options);
  }
}
