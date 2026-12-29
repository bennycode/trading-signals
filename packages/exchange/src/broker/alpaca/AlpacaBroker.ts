import {randomUUID} from 'node:crypto';
import {cancelAlpacaOrder} from './cancelAlpacaOrder.js';
import {
  OrderType,
  type OrderOptions,
  type PendingOrder,
  type PendingStopLimitOrder,
  type PendingStopOrder,
} from '../Broker.js';
import type {MarketDataSource} from '../MarketDataSource.js';
import type {TradingPair} from '../TradingPair.js';
import {AlpacaBrokerMapper} from './AlpacaBrokerMapper.js';
import {
  ALPACA_CRYPTO_FEE_RATES,
  ALPACA_CRYPTO_TRADING_RULES,
  ALPACA_FRACTIONAL_TRADING_RULES,
  ALPACA_STOCK_FEE_RATES,
} from './alpacaDefaults.js';
import {AlpacaReadBroker} from './AlpacaReadBroker.js';
import {createAlpacaSymbol, isAlpacaCryptoSymbol} from './alpacaSymbol.js';
import {subscribeToFills} from './subscribeToFills.js';
import type {AlpacaTradingStreamCredentials} from './api/AlpacaTradingStream.js';
import {patchAlpacaStop} from './patchAlpacaStop.js';

export class AlpacaBroker extends AlpacaReadBroker {
  static NAME = 'Alpaca';
  static DEFAULT_CRYPTO_FEE_RATES = ALPACA_CRYPTO_FEE_RATES;
  static DEFAULT_STOCK_FEE_RATES = ALPACA_STOCK_FEE_RATES;
  static DEFAULT_CRYPTO_TRADING_RULES = ALPACA_CRYPTO_TRADING_RULES;
  static DEFAULT_FRACTIONAL_TRADING_RULES = ALPACA_FRACTIONAL_TRADING_RULES;

  /** @see https://docs.alpaca.markets/us/reference/postorder */
  static readonly CLIENT_ORDER_ID_MAX_LENGTH = 128;

  readonly #credentials: AlpacaTradingStreamCredentials;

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
    const {apiKey, apiSecret, marketData, usePaperTrading} = options;
    const credentials = {apiKey, apiSecret, usePaperTrading};
    super(AlpacaBroker.NAME, credentials, marketData);
    this.#credentials = credentials;
  }

  getName() {
    return AlpacaBroker.NAME;
  }

  /** @see https://docs.alpaca.markets/us/docs/working-with-orders#using-client-order-ids */
  override get supportsClientOrderIds(): boolean {
    return true;
  }

  protected override get clientOrderIdMaxLength(): number {
    return AlpacaBroker.CLIENT_ORDER_ID_MAX_LENGTH;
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

    const subscription = subscribeToFills(this.#credentials, fill => this.emit(topicId, fill));
    return this.topics.watch(topicId, subscription);
  }

  async cancelOpenOrders(pair: TradingPair): Promise<string[]> {
    const canceledOrders: string[] = [];
    const symbol = await this.createReliableSymbol(pair);
    const openOrders = await this.api.getOrders({status: 'open', symbols: symbol});
    const deleteOrders = openOrders.map(openOrder => {
      canceledOrders.push(openOrder.id);
      return this.cancelOrderById(pair, openOrder.id);
    });
    await Promise.all(deleteOrders);
    return canceledOrders;
  }

  async cancelOrderById(_pair: TradingPair, orderId: string): Promise<void> {
    await cancelAlpacaOrder(this.api, orderId);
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

    return patchAlpacaStop(this.api, pair, resting, prices);
  }

  /**
   * Note: Alpaca supports SHORT orders but does not support holding a LONG & SHORT order simultaneously.
   *
   * @see https://docs.alpaca.markets/docs/working-with-orders#place-new-orders
   */
  protected async submitOrder(pair: TradingPair, options: OrderOptions): Promise<PendingOrder> {
    const isCrypto = await isAlpacaCryptoSymbol(this.api, pair);
    const symbol = createAlpacaSymbol(pair, isCrypto);
    /*
     * Even when the caller supplied no id, give it one to look up if the response is lost.
     * @see https://docs.alpaca.markets/us/docs/working-with-orders#using-client-order-ids
     */
    const config = AlpacaBrokerMapper.toOrderRequest(options, symbol, isCrypto, options.clientOrderId ?? randomUUID());
    const order = await this.api.postOrder(config);
    return AlpacaBrokerMapper.toPendingOrder(order, pair, options);
  }
}
