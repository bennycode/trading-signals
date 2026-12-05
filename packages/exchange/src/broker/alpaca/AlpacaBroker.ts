import {randomUUID} from 'node:crypto';
import Big from 'big.js';
import {ms} from 'ms';
import {SimplifiedHttpError} from '../../util/SimplifiedHttpError.js';
import {AlpacaBrokerMapper} from './AlpacaBrokerMapper.js';
import {
  Broker,
  type Balance,
  type Candle,
  type CandleImportRequest,
  type ClientOrderState,
  type FeeRate,
  type Fill,
  type LimitOrderOptions,
  type MarketOrderOptions,
  type OrderOptions,
  OrderPosition,
  OrderType,
  type PendingLimitOrder,
  type PendingMarketOrder,
  type PendingStopLimitOrder,
  type PendingStopOrder,
  type StopLimitOrderOptions,
  type StopOrderOptions,
  type PendingOrder,
  type TradingRules,
} from '../Broker.js';
import type {CandleFeed, MarketDataSource} from '../MarketDataSource.js';
import type {TradingPair} from '../TradingPair.js';
import {createAlpacaSymbol, isAlpacaCryptoSymbol} from './alpacaSymbol.js';
import {AlpacaAssetClass, AlpacaOrderSide, AlpacaOrderStatus, type OrderCommitment} from './api/schema/OrderSchema.js';
import {AlpacaAPI} from './api/AlpacaAPI.js';
import {alpacaTradingWebSocket, type AlpacaTradingConnection} from './AlpacaTradingWebSocket.js';
import {TradeUpdateEvent, type TradeUpdateMessage} from './api/schema/TradingStreamSchema.js';

/**
 * Alpaca rejects to cancel already filled orders with:
 *
 * status: 422 Unprocessable Entity
 * body: {"code":42210000,"message":"order is already in \"filled\" state"}
 */
function isAlreadyFilledOrder(error: unknown) {
  if (!(error instanceof SimplifiedHttpError) || error.status !== 422) {
    return false;
  }
  const data = error.data;
  return !!data && typeof data === 'object' && 'code' in data && data.code === 42210000;
}

export class AlpacaBroker extends Broker implements CandleFeed {
  readonly #alpacaAPI: AlpacaAPI;
  readonly #marketData: MarketDataSource;
  readonly #candleListenerByTopic = new Map<string, (candle: unknown) => void>();

  readonly #orderTopics: Map<string, (message: TradeUpdateMessage) => void> = new Map();
  #tradingConnectionId: string | null = null;
  readonly #connectTradingStream: () => Promise<AlpacaTradingConnection>;

  constructor(options: {
    apiKey: string;
    apiSecret: string;
    usePaperTrading: boolean;
    /**
     * Market-data source for candle methods. Required: every broker delegates candle calls
     * to its `marketData`. The default Alpaca pairing comes from `getAlpacaClient`, which
     * wires an `AlpacaMarketData` from the same credentials.
     */
    marketData: MarketDataSource;
  }) {
    super(AlpacaBroker.NAME);

    this.#alpacaAPI = new AlpacaAPI({
      apiKey: options.apiKey,
      apiSecret: options.apiSecret,
      usePaperTrading: options.usePaperTrading,
    });

    this.#marketData = options.marketData;

    this.#connectTradingStream = async (): Promise<AlpacaTradingConnection> => {
      return alpacaTradingWebSocket.connect(options);
    };
  }

  static NAME = 'Alpaca';

  /**
   * Charged on the credited asset. Assumes 30-day volume tier 1.
   *
   * @see https://docs.alpaca.markets/docs/crypto-fees
   * @see https://files.alpaca.markets/disclosures/library/BrokFeeSched.pdf
   */
  static DEFAULT_CRYPTO_FEE_RATES: FeeRate = {
    [OrderType.LIMIT]: new Big(0.0015),
    [OrderType.MARKET]: new Big(0.0025),
  };

  /**
   * US equities are commission-free. SEC and FINRA TAF charges still apply to sales but do
   * not fit a per-leg rate, so they are left out.
   *
   * @see https://files.alpaca.markets/disclosures/library/BrokFeeSched.pdf
   */
  static DEFAULT_STOCK_FEE_RATES: FeeRate = {
    [OrderType.LIMIT]: new Big(0),
    [OrderType.MARKET]: new Big(0),
  };

  /**
   * Default trading rules for crypto pairs on Alpaca.
   * Use `getTradingRules()` with a live connection for pair-specific values.
   *
   * @see https://docs.alpaca.markets/docs/crypto-trading-1#minimum-order-size
   */
  static DEFAULT_CRYPTO_TRADING_RULES = {
    base_increment: '0.0001',
    base_max_size: Number.MAX_SAFE_INTEGER.toString(),
    base_min_size: '0.0001',
    counter_increment: '0.01',
    counter_min_size: '1',
  };

  /**
   * Default trading rules for non-crypto (fractional/notional) assets on Alpaca.
   * Notional and quantity fields can take up to 9 decimal places. Alpaca defines no
   * minimum quantity (only a ~$1 notional floor: "buy as little as $1 worth of shares"),
   * so `base_min_size` is set to the smallest placeable order: one `base_increment`.
   *
   * @see https://docs.alpaca.markets/docs/fractional-trading#supported-order-types
   */
  static DEFAULT_FRACTIONAL_TRADING_RULES = {
    base_increment: '0.000000001',
    base_max_size: Number.MAX_SAFE_INTEGER.toString(),
    /** Alpaca defines only a $1 notional floor, not a quantity minimum, so the smallest placeable order is one increment */
    base_min_size: '0.000000001',
    counter_increment: '0.01',
    counter_min_size: '1',
  };

  async getCandles(pair: TradingPair, request: CandleImportRequest): Promise<Candle[]> {
    return this.#marketData.getCandles(pair, request);
  }

  async getLatestCandle(pair: TradingPair, intervalInMillis: number): Promise<Candle> {
    return this.#marketData.getLatestCandle(pair, intervalInMillis);
  }

  async getRecentCandles(pair: TradingPair, count: number, intervalInMillis: number): Promise<Candle[]> {
    return this.#marketData.getRecentCandles(pair, count, intervalInMillis);
  }

  async getRecentCandlesForPairs(
    pairs: readonly TradingPair[],
    count: number,
    intervalInMillis: number
  ): Promise<Map<string, Candle[]>> {
    return this.#marketData.getRecentCandlesForPairs(pairs, count, intervalInMillis);
  }

  getName() {
    return AlpacaBroker.NAME;
  }

  /** @see https://docs.alpaca.markets/us/docs/working-with-orders#using-client-order-ids */
  override get supportsClientOrderIds(): boolean {
    return true;
  }

  /** Statuses after which an order can neither fill nor be cancelled any further. */
  static readonly #FINISHED = new Set<string>([
    AlpacaOrderStatus.CANCELED,
    AlpacaOrderStatus.EXPIRED,
    AlpacaOrderStatus.FILLED,
    AlpacaOrderStatus.REJECTED,
    AlpacaOrderStatus.REPLACED,
  ]);

  override async findOrderByClientId(pair: TradingPair, clientOrderId: string): Promise<ClientOrderState | undefined> {
    const order = await this.#alpacaAPI.getOrderByClientOrderId(clientOrderId);
    if (!order) {
      return undefined;
    }
    // Alpaca looks client ids up account-wide, so the order found can be another instrument's.
    const traded = AlpacaBrokerMapper.symbolToPair(order.symbol, order.asset_class);
    if (traded.asString('/') !== pair.asString('/')) {
      throw new Error(
        `Client order id "${clientOrderId}" belongs to an order for ${traded.asString('/')}, not ${pair.asString('/')}.`
      );
    }
    // A fully filled order can still be settling (`calculated`), but nothing more will fill.
    const fullyFilled = order.qty !== null && new Big(order.filled_qty).gte(order.qty);
    return AlpacaBroker.#FINISHED.has(order.status) || fullyFilled
      ? {filledSize: order.filled_qty, kind: 'closed', orderId: order.id}
      : {filledSize: order.filled_qty, kind: 'open', order: AlpacaBrokerMapper.toOpenOrder(order, pair)};
  }

  /** @see https://docs.alpaca.markets/us/reference/postorder */
  static readonly CLIENT_ORDER_ID_MAX_LENGTH = 128;

  protected override get clientOrderIdMaxLength(): number {
    return AlpacaBroker.CLIENT_ORDER_ID_MAX_LENGTH;
  }

  getSmallestInterval() {
    return ms('1m');
  }

  /**
   * Original time format from Alpaca is "RFC 3339" (i.e. "2023-08-08T18:58:27.26720022-04:00"),
   * we convert it to "ISO 8601 UTC" (i.e. "2023-08-08T22:58:27.267Z").
   */
  async getTime() {
    const clock = await this.#alpacaAPI.getClock();
    return new Date(clock.timestamp).toISOString();
  }

  async watchCandles(pair: TradingPair, intervalInMillis: number, openTimeInISO: string) {
    const topicId = await this.#marketData.watchCandles(pair, intervalInMillis, openTimeInISO);
    const forwarder = (candle: unknown) => this.emit(topicId, candle);
    this.#marketData.on(topicId, forwarder);
    this.#candleListenerByTopic.set(topicId, forwarder);
    return topicId;
  }

  unwatchCandles(topicId: string): void {
    const forwarder = this.#candleListenerByTopic.get(topicId);
    if (forwarder) {
      this.#marketData.off(topicId, forwarder);
      this.#candleListenerByTopic.delete(topicId);
    }
    this.#marketData.unwatchCandles(topicId);
    this.removeAllListeners(topicId);
  }

  /**
   * Subscribe to real-time order fill updates via Alpaca's trading WebSocket stream.
   * The stream is account-wide and delivers events for all orders.
   * Only `fill` events are emitted as Fill objects.
   *
   * @see https://docs.alpaca.markets/docs/websocket-streaming
   */
  async watchOrders() {
    const topicId = randomUUID();

    if (!this.#tradingConnectionId) {
      const connection = await this.#connectTradingStream();
      this.#tradingConnectionId = connection.connectionId;
    }

    const cb = (message: TradeUpdateMessage) => {
      if (message.event === TradeUpdateEvent.FILL) {
        const pair = AlpacaBrokerMapper.symbolToPair(message.order.symbol, message.order.asset_class);
        const fill = AlpacaBrokerMapper.toFilledOrder(message.order, pair);
        this.emit(topicId, fill);
      }
    };

    alpacaTradingWebSocket.onTradeUpdate(this.#tradingConnectionId, cb);
    this.#orderTopics.set(topicId, cb);
    return topicId;
  }

  unwatchOrders(topicId: string): void {
    this.removeAllListeners(topicId);
    const cb = this.#orderTopics.get(topicId);
    if (cb && this.#tradingConnectionId) {
      alpacaTradingWebSocket.offTradeUpdate(this.#tradingConnectionId, cb);
      this.#orderTopics.delete(topicId);
    }
  }

  /**
   * Closes the trading WebSocket. The injected `marketData` is owned by the caller and not
   * disconnected here.
   */
  disconnect(): void {
    if (this.#tradingConnectionId) {
      alpacaTradingWebSocket.disconnect(this.#tradingConnectionId);
      this.#tradingConnectionId = null;
    }
    this.#orderTopics.clear();
  }

  async #createReliableSymbol(pair: TradingPair) {
    const isCrypto = await isAlpacaCryptoSymbol(this.#alpacaAPI, pair);
    return createAlpacaSymbol(pair, isCrypto);
  }

  /** @see https://docs.alpaca.markets/reference/getallopenpositions */
  async listBalances(): Promise<Balance[]> {
    const positions = await this.#alpacaAPI.getPositions();
    const balances = positions.map(position => AlpacaBrokerMapper.toBalance(position));

    /*
     * The Alpaca exchange handles available portfolio cash within the "Account API"
     * @see https://alpaca.markets/docs/api-references/trading-api/account/
     */
    /*
     * Orders before cash: a buy that fills between the two reads is then counted in both, which
     * understates what is free. The other way round it would be in neither and overstate it.
     */
    const openOrders = await this.#alpacaAPI.getOpenOrderCommitments();
    const account = await this.#alpacaAPI.getAccount();
    const cash = new Big(account.cash);
    const committed = AlpacaBroker.#cashCommitted(openOrders);
    // A margin debit leaves cash below zero, which nothing can be held from.
    const held = committed.gt(cash) ? (cash.gt(0) ? cash : new Big(0)) : committed;

    balances.push({
      available: cash.minus(held).gt(0) ? cash.minus(held).toFixed() : '0',
      currency: account.currency,
      hold: held.toFixed(),
      position: OrderPosition.LONG,
    });

    return balances;
  }

  /**
   * Cash that open buy orders have spoken for. Alpaca leaves `cash` untouched while a buy rests,
   * and the buying-power fields that do move are scaled by the account's margin multiplier, so the
   * part still free to spend is worked out from the orders themselves: what remains unfilled, at the
   * price each one names. A market order for a quantity names no price until it fills, so it is not
   * counted; one for an amount of cash is.
   */
  static #cashCommitted(orders: readonly OrderCommitment[]): Big {
    return orders
      .filter(order => order.side === AlpacaOrderSide.BUY)
      .reduce((sum, order) => {
        const unfilled = new Big(order.qty ?? 0).minus(order.filled_qty);
        // What has filled already left the cash; only the rest is still spoken for.
        const spent = new Big(order.filled_qty).mul(order.filled_avg_price ?? 0);
        if (order.notional !== null) {
          return sum.plus(new Big(order.notional).minus(spent));
        }
        const price = order.limit_price ?? order.stop_price;
        if (price === null) {
          return sum;
        }
        // An option is quoted per share and sized in contracts of 100 shares.
        const multiplier = order.asset_class === AlpacaAssetClass.US_OPTION ? 100 : 1;
        return sum.plus(unfilled.mul(price).mul(multiplier));
      }, new Big(0));
  }

  async cancelOpenOrders(pair: TradingPair): Promise<string[]> {
    const canceledOrders: string[] = [];
    const symbol = await this.#createReliableSymbol(pair);
    const openOrders = await this.#alpacaAPI.getOrders({status: 'open', symbols: symbol});
    const deleteOrders = openOrders.map(openOrder => {
      canceledOrders.push(openOrder.id);
      return this.cancelOrderById(pair, openOrder.id);
    });
    await Promise.all(deleteOrders);
    return canceledOrders;
  }

  async cancelOrderById(_pair: TradingPair, orderId: string): Promise<void> {
    try {
      await this.#alpacaAPI.deleteOrder(orderId);
    } catch (error) {
      if (!isAlreadyFilledOrder(error)) {
        throw error;
      }
    }
  }

  /**
   * Replaces a resting stop-limit in one call, which the base class cannot do: it cancels and
   * re-places, leaving the position unprotected in between. Alpaca patches the order in place, so
   * the position is never bare and there is nothing to restore if the venue rejects the change.
   *
   * A plain stop goes the long way round, because the patch cannot carry a limit price onto one:
   * Alpaca answers `stop orders must not have limit_price` (42210000) and leaves the order as it
   * was. Its type is fixed once placed, so becoming a stop-limit means being replaced by one.
   *
   * @see https://docs.alpaca.markets/reference/patchorderbyorderid
   */
  override async replaceStopOrder(
    pair: TradingPair,
    resting: PendingStopLimitOrder | PendingStopOrder,
    prices: {price: string; stopPrice: string}
  ): Promise<PendingStopLimitOrder> {
    if (resting.type !== OrderType.STOP_LIMIT) {
      return super.replaceStopOrder(pair, resting, prices);
    }

    const patched = await this.#alpacaAPI.patchOrder(resting.id, {
      limit_price: prices.price,
      stop_price: prices.stopPrice,
    });
    const replacement = AlpacaBrokerMapper.toOpenOrder(patched, pair);

    /*
     * A patch that came back as anything but a stop-limit did not apply what this method promises,
     * and reporting it as a move would claim prices the position is not actually protected at.
     */
    if (replacement.type !== OrderType.STOP_LIMIT) {
      throw new Error(
        `Replacing the "${pair.base}" stop returned a "${replacement.type}" order rather than a stop-limit, so the limit of "${prices.price}" was not applied.`
      );
    }

    return replacement;
  }

  /** @see https://docs.alpaca.markets/reference/getallorders */
  async getOpenOrders(pair: TradingPair): Promise<PendingOrder[]> {
    const symbol = await this.#createReliableSymbol(pair);
    const orders = await this.#alpacaAPI.getOrders({status: 'open', symbols: symbol});
    return orders.map(order => AlpacaBrokerMapper.toOpenOrder(order, pair));
  }

  /**
   * @see https://docs.alpaca.markets/reference/getallorders
   */
  async getFills(pair: TradingPair): Promise<Fill[]> {
    const symbol = await this.#createReliableSymbol(pair);
    const orders = await this.#alpacaAPI.getOrders({status: 'closed', symbols: symbol});
    const filledOrders = orders.filter(order => order.status === AlpacaOrderStatus.FILLED);
    return filledOrders.map(order => AlpacaBrokerMapper.toFilledOrder(order, pair));
  }

  async getFillByOrderId(pair: TradingPair, orderId: string): Promise<Fill | undefined> {
    const fills = await this.getFills(pair);
    return fills.find(fill => fill.order_id === orderId);
  }

  /**
   * Notes:
   * - For "USD" pairs, the minimum order size calculation is: 1/USD asset price.
   * - You can now buy as little as $1 worth of shares for over 2,000 US equities.
   *
   * @see https://docs.alpaca.markets/docs/fractional-trading
   * @see https://docs.alpaca.markets/docs/crypto-trading-1#minimum-order-size
   */
  async getTradingRules(pair: TradingPair): Promise<TradingRules> {
    const isCrypto = await isAlpacaCryptoSymbol(this.#alpacaAPI, pair);
    const symbol = createAlpacaSymbol(pair, isCrypto);
    const assetClass = isCrypto ? 'crypto' : 'us_equity';
    const assets = await this.#alpacaAPI.getAssets({asset_class: assetClass});
    const asset = assets.find(a => a.symbol === symbol);

    if (!asset) {
      throw new Error(`Could not find trading rules for symbol "${symbol}" of asset class "${assetClass}".`);
    }

    if (asset.class !== 'crypto') {
      // Alpaca names a stock by its ticker alone and trades it in dollars, whatever the pair says.
      if (pair.counter !== 'USD') {
        throw new Error(`Alpaca trades "${pair.base}" in USD, not "${pair.counter}".`);
      }
      return {...AlpacaBroker.DEFAULT_FRACTIONAL_TRADING_RULES, pair};
    }

    const defaults = AlpacaBroker.DEFAULT_CRYPTO_TRADING_RULES;
    return {
      base_increment: asset.min_trade_increment || defaults.base_increment,
      base_max_size: Number.MAX_SAFE_INTEGER.toString(),
      base_min_size: asset.min_order_size || defaults.base_min_size,
      counter_increment: asset.price_increment || defaults.counter_increment,
      counter_min_size: pair.counter === 'USD' ? '1' : '0',
      pair,
    };
  }

  /**
   * @see https://docs.alpaca.markets/docs/crypto-fees
   * @see https://files.alpaca.markets/disclosures/library/BrokFeeSched.pdf
   */
  async getFeeRates(pair: TradingPair): Promise<FeeRate> {
    // TODO: Refine the crypto rates according to "30-Day Crypto Volume (USD)"
    const isCrypto = await isAlpacaCryptoSymbol(this.#alpacaAPI, pair);
    return isCrypto ? AlpacaBroker.DEFAULT_CRYPTO_FEE_RATES : AlpacaBroker.DEFAULT_STOCK_FEE_RATES;
  }

  /**
   * Note: Alpaca supports SHORT orders but does not support holding a LONG & SHORT order simultaneously.
   *
   * @see https://docs.alpaca.markets/docs/working-with-orders#place-new-orders
   */
  protected override async placeOrder(pair: TradingPair, options: LimitOrderOptions): Promise<PendingLimitOrder>;
  protected override async placeOrder(pair: TradingPair, options: MarketOrderOptions): Promise<PendingMarketOrder>;
  protected override async placeOrder(pair: TradingPair, options: StopOrderOptions): Promise<PendingStopOrder>;
  protected override async placeOrder(
    pair: TradingPair,
    options: StopLimitOrderOptions
  ): Promise<PendingStopLimitOrder>;
  protected override async placeOrder(pair: TradingPair, options: OrderOptions): Promise<PendingOrder> {
    const isCrypto = await isAlpacaCryptoSymbol(this.#alpacaAPI, pair);
    const symbol = createAlpacaSymbol(pair, isCrypto);
    /*
     * The client-side id makes order placement safe to retry: a re-submission carries the same
     * id, so if the original POST already landed server-side, Alpaca rejects the duplicate
     * instead of opening a second position — and operators can reconcile any in-doubt
     * submission by querying the id.
     * @see https://docs.alpaca.markets/us/docs/working-with-orders#using-client-order-ids
     */
    const config = AlpacaBrokerMapper.toOrderRequest(options, symbol, isCrypto, options.clientOrderId ?? randomUUID());
    const order = await this.#alpacaAPI.postOrder(config);
    return AlpacaBrokerMapper.toPendingOrder(order, pair, options);
  }
}
