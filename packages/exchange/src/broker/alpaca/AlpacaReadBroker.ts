import {ms} from 'ms';
import type {Balance, ClientOrderState, FeeRate, Fill, Holding, PendingOrder, TradingRules} from '../Broker.js';
import type {MarketDataSource} from '../MarketDataSource.js';
import type {TradingPair} from '../TradingPair.js';
import {VenueBroker} from '../VenueBroker.js';
import {AlpacaBrokerMapper} from './AlpacaBrokerMapper.js';
import {alpacaCashBalance} from './alpacaCashBalance.js';
import {ALPACA_CRYPTO_FEE_RATES, ALPACA_STOCK_FEE_RATES} from './alpacaDefaults.js';
import {createAlpacaSymbol, isAlpacaCryptoSymbol} from './alpacaSymbol.js';
import {AlpacaAPI} from './api/AlpacaAPI.js';
import type {AlpacaTradingStreamCredentials} from './api/AlpacaTradingStream.js';
import {AlpacaOrderStatus} from './api/schema/OrderSchema.js';
import {findAlpacaOrder} from './findAlpacaOrder.js';
import {readAlpacaTradingRules} from './readAlpacaTradingRules.js';

/** Everything {@link AlpacaBroker} only reads: the account, its orders and what trading costs. */
export abstract class AlpacaReadBroker extends VenueBroker {
  protected readonly api: AlpacaAPI;

  constructor(loggerName: string, credentials: AlpacaTradingStreamCredentials, marketData: MarketDataSource) {
    super(loggerName, marketData);
    this.api = new AlpacaAPI(credentials);
  }

  getSmallestInterval() {
    return ms('1m');
  }

  /**
   * Original time format from Alpaca is "RFC 3339" (i.e. "2023-08-08T18:58:27.26720022-04:00"),
   * we convert it to "ISO 8601 UTC" (i.e. "2023-08-08T22:58:27.267Z").
   */
  async getTime() {
    const clock = await this.api.getClock();
    return new Date(clock.timestamp).toISOString();
  }

  protected async createReliableSymbol(pair: TradingPair) {
    const isCrypto = await isAlpacaCryptoSymbol(this.api, pair);
    return createAlpacaSymbol(pair, isCrypto);
  }

  /** @see https://docs.alpaca.markets/reference/getallopenpositions */
  async listBalances(): Promise<Balance[]> {
    const positions = await this.api.getPositions();
    /*
     * Orders before cash: a buy that fills between the two reads is then counted in both, which
     * understates what is free. The other way round it would be in neither and overstate it.
     */
    const openOrders = await this.api.getOpenOrderCommitments();
    const account = await this.api.getAccount();

    return [
      ...positions.map(position => AlpacaBrokerMapper.toBalance(position)),
      alpacaCashBalance(account, openOrders),
    ];
  }

  override async listHoldings(): Promise<Holding[]> {
    const positions = await this.api.getPositions();
    return positions.map(position => AlpacaBrokerMapper.toHolding(position));
  }

  /** @see https://docs.alpaca.markets/reference/getallorders */
  async getOpenOrders(pair: TradingPair): Promise<PendingOrder[]> {
    const symbol = await this.createReliableSymbol(pair);
    const orders = await this.api.getOrders({status: 'open', symbols: symbol});
    return orders.map(order => AlpacaBrokerMapper.toOpenOrder(order, pair));
  }

  /**
   * ponytail: one page of up to 500 orders, follow Alpaca's cursor if an account ever holds more.
   *
   * @see https://docs.alpaca.markets/reference/getallorders
   */
  override async listOpenOrders(): Promise<PendingOrder[]> {
    const orders = await this.api.getOrders({limit: 500, status: 'open'});
    return orders.map(order =>
      AlpacaBrokerMapper.toOpenOrder(order, AlpacaBrokerMapper.symbolToPair(order.symbol, order.asset_class))
    );
  }

  /**
   * @see https://docs.alpaca.markets/reference/getallorders
   */
  async getFills(pair: TradingPair): Promise<Fill[]> {
    const symbol = await this.createReliableSymbol(pair);
    const orders = await this.api.getOrders({status: 'closed', symbols: symbol});
    const filledOrders = orders.filter(order => order.status === AlpacaOrderStatus.FILLED);
    return filledOrders.map(order => AlpacaBrokerMapper.toFilledOrder(order, pair));
  }

  override async findOrderByClientId(pair: TradingPair, clientOrderId: string): Promise<ClientOrderState | undefined> {
    return findAlpacaOrder(this.api, pair, clientOrderId);
  }

  async getTradingRules(pair: TradingPair): Promise<TradingRules> {
    return readAlpacaTradingRules(this.api, pair);
  }

  /**
   * @see https://docs.alpaca.markets/docs/crypto-fees
   * @see https://files.alpaca.markets/disclosures/library/BrokFeeSched.pdf
   */
  async getFeeRates(pair: TradingPair): Promise<FeeRate> {
    // TODO: Refine the crypto rates according to "30-Day Crypto Volume (USD)"
    const isCrypto = await isAlpacaCryptoSymbol(this.api, pair);
    return isCrypto ? ALPACA_CRYPTO_FEE_RATES : ALPACA_STOCK_FEE_RATES;
  }
}
