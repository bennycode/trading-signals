import {randomUUID} from 'node:crypto';
import Big from 'big.js';
import {ms} from 'ms';
import {
  OrderPosition,
  OrderSide,
  OrderType,
  type Balance,
  type ExchangeAvailableBalance,
  type FeeRate,
  type Fill,
  type Holding,
  type OrderOptions,
  type PendingOrder,
  type TradingRules,
} from '../Broker.js';
import {TradingPair} from '../TradingPair.js';
import type {MarketDataSource} from '../MarketDataSource.js';
import {VenueBroker} from '../VenueBroker.js';
import {Trading212API} from './api/Trading212API.js';
import type {Instrument} from './api/schema/InstrumentSchema.js';
import {Trading212OrderStatus, Trading212StopTimeValidity, Trading212TimeValidity} from './api/schema/OrderSchema.js';
import {Trading212BrokerMapper} from './Trading212BrokerMapper.js';
import {watchTrading212Fills} from './Trading212FillWatch.js';
import {InstrumentLists} from './InstrumentLists.js';
import {remembered} from './remembered.js';
import {
  CURRENCY_CONVERSION_FEE_RATE,
  FX_FILL_MAX_AGE_MS,
  FX_HISTORY_PAGES,
  FX_RATE_TTL_MS,
  FX_RATE_WAIT_MS,
  Trading212Rates,
} from './Trading212Rates.js';
import type {Trading212Symbols} from './Trading212Symbols.js';

export class Trading212Broker extends VenueBroker {
  static readonly NAME = 'Trading212';

  /**
   * Trading212 charges 0% commission on equity trades. Currency-conversion fees apply on
   * trades whose instrument currency differs from the account currency — `getFeeRates`
   * surfaces those as `CURRENCY_CONVERSION_FEE` so strategies can subtract them up front.
   *
   * @see https://helpcentre.trading212.com/hc/en-us/articles/360008842317
   */
  static readonly DEFAULT_FEE_RATES: FeeRate = {
    [OrderType.LIMIT]: new Big(0),
    [OrderType.MARKET]: new Big(0),
  };

  static readonly FX_HISTORY_PAGES = FX_HISTORY_PAGES;
  static readonly FX_RATE_TTL_MS = FX_RATE_TTL_MS;
  static readonly FX_RATE_WAIT_MS = FX_RATE_WAIT_MS;
  static readonly FX_FILL_MAX_AGE_MS = FX_FILL_MAX_AGE_MS;
  static readonly CURRENCY_CONVERSION_FEE_RATE = CURRENCY_CONVERSION_FEE_RATE;

  static readonly INSTRUMENTS_TTL_MS = InstrumentLists.TTL_MS;

  /**
   * Default poll interval for `watchOrders()`. Trading212 documents `/equity/history/orders`
   * as 1 req / 60s, so going faster just burns into the retry-delay window.
   */
  static readonly ORDER_POLL_INTERVAL_MS = 60_000;

  readonly #api: Trading212API;
  readonly #environment: 'demo' | 'live';
  /** Names the account, so every broker on it shares one fill poll. */
  readonly #pollKey: string;
  /**
   * The account's id and currency, which never change, read once: Trading212 answers it once per 30
   * seconds, so asking on every balance read held each read up past any reasonable wait.
   */
  readonly #accountInfo = remembered(() => this.#api.getAccountInfo());
  readonly #rates: Trading212Rates;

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
    super(Trading212Broker.NAME, options.marketData);
    this.#api = new Trading212API(options);
    this.#rates = new Trading212Rates(this.#api);
    this.#environment = options.usePaperTrading ? 'demo' : 'live';
    // The secret too, so a broker with new credentials never joins a poll still asking with the old ones.
    this.#pollKey = `${this.#environment}:${options.apiKey}:${options.apiSecret}`;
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

  /**
   * Trading212 does not expose a server-time endpoint. The local clock is returned in ISO 8601
   * UTC; callers that need exchange-side time should consult instrument working schedules.
   */
  async getTime() {
    return new Date().toISOString();
  }

  /**
   * The default probe uses `getTime()`, but Trading212's `getTime()` never leaves the process,
   * so it would accept any credentials. Probe `/equity/account/cash` instead: it is authenticated
   * and has the most generous rate limit of Trading212's account endpoints (1 request per 2s,
   * vs. 30s for account info — see `getRetryDelay` in `Trading212API`).
   */
  override async verifyCredentials(): Promise<void> {
    await this.#api.getAccountCash();
  }

  override async toSymbolPair(pair: TradingPair): Promise<TradingPair> {
    return (await this.#getSymbols()).pairOf(pair);
  }

  protected override async marketPair(pair: TradingPair): Promise<TradingPair> {
    return (await this.#getSymbols()).marketPairOf(pair);
  }

  /**
   * Every instrument Trading212 lists. The list is several megabytes, the same for every account of an
   * environment, and Trading212 allows one request for it per 50 seconds, so one copy is shared by every
   * broker in the process and fetched again only once it is {@link INSTRUMENTS_TTL_MS} old. A failed
   * fetch is dropped, so the next caller tries again.
   */
  listInstruments(): Promise<Instrument[]> {
    return this.#instrumentList().instruments;
  }

  /**
   * The names of every instrument. Required: a symbol that cannot be translated would be sent as a
   * ticker nobody lists, and fail as an order or look like an empty one, so a key needs the `metadata`
   * scope, which reading trading rules always needed anyway.
   */
  #getSymbols(): Promise<Trading212Symbols> {
    return this.#instrumentList().symbols;
  }

  #instrumentList() {
    return InstrumentLists.of(this.#environment, () => this.#api.getInstruments());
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
    await Promise.all([this.#accountInfo(), this.#getSymbols()]);
    const leave = await watchTrading212Fills(
      this.#pollKey,
      {
        accountCurrency: async () => (await this.#accountInfo()).currencyCode,
        api: this.#api,
        intervalMs: intervalInMillis,
        // Read on every poll, so names that were unavailable when watching began are used once they are known.
        symbols: () => this.#getSymbols(),
      },
      {error: error => this.emit('error', error), fill: fill => this.emit(topicId, fill)}
    );
    return this.topics.add(topicId, leave);
  }

  /**
   * Lists open positions plus account cash. A position's currency is its symbol (e.g. "META"), as
   * strategies name the pair; account cash uses the account's `currencyCode` (e.g. "EUR").
   */
  async listBalances(): Promise<Balance[]> {
    const {balances} = await this.#readBalances();
    return balances;
  }

  override async listHoldings(): Promise<Holding[]> {
    const [positions, symbols] = await Promise.all([this.#api.getEquityPositions(), this.#getSymbols()]);
    return positions.map(position => ({
      ...Trading212BrokerMapper.toHolding(position),
      symbol: symbols.symbolOf(position.instrument.ticker),
    }));
  }

  async #readBalances(): Promise<{balances: Balance[]; currency: string}> {
    const [positions, cash, accountInfo, symbols] = await Promise.all([
      this.#api.getPositions(),
      this.#api.getAccountCash(),
      this.#accountInfo(),
      this.#getSymbols(),
    ]);

    const balances = positions.map((position): Balance => {
      const quoted = symbols.currencyOf(position.ticker);
      return {
        ...Trading212BrokerMapper.toBalance(position),
        currency: symbols.symbolOf(position.ticker),
        price: quoted ? {amount: new Big(position.currentPrice).toFixed(), currency: quoted} : undefined,
      };
    });

    balances.push({
      available: new Big(cash.free).toFixed(),
      currency: accountInfo.currencyCode,
      hold: new Big(cash.blocked ?? 0).toFixed(),
      position: OrderPosition.LONG,
    });

    return {balances, currency: accountInfo.currencyCode};
  }

  /**
   * The cash spendable on the pair, in the pair's currency. A EUR account buys a USD share by
   * converting its EUR when the order fills, so its EUR cash counts, at today's rate and less the
   * conversion fee, as the dollars it can spend.
   */
  override async getAvailableBalances(pair: TradingPair): Promise<ExchangeAvailableBalance> {
    const [{balances, currency}, symbol] = await Promise.all([this.#readBalances(), this.toSymbolPair(pair)]);
    const base = new Big(balances.find(balance => balance.currency === symbol.base)?.available ?? 0);
    const cash = new Big(balances.find(balance => balance.currency === currency)?.available ?? 0);
    return {base, counter: await this.#rates.spendable(cash, pair.counter, currency)};
  }

  async getOpenOrders(pair: TradingPair): Promise<PendingOrder[]> {
    const [orders, ticker] = await Promise.all([this.#api.getOrders(), this.#tickerOf(pair)]);
    /*
     * VALUE-strategy orders (notional amount in `value` instead of `quantity`) are dropped: neutral
     * `PendingOrder.size` is base-asset units, not notional. Resting stops are not dropped, because
     * a caller that cannot see them cannot tell a protected position from a bare one.
     */
    return orders
      .filter(order => order.ticker === ticker && order.quantity != null)
      .map(order => Trading212BrokerMapper.toOpenOrder(order, pair));
  }

  /** Leaves out orders for an amount of money, for the reason given in {@link getOpenOrders}. */
  override async listOpenOrders(): Promise<PendingOrder[]> {
    const [orders, symbols, {currencyCode}] = await Promise.all([
      this.#api.getOrders(),
      this.#getSymbols(),
      this.#accountInfo(),
    ]);
    return orders
      .filter(order => order.quantity != null)
      .map(order => {
        const counter = symbols.currencyOf(order.ticker) ?? currencyCode;
        return Trading212BrokerMapper.toOpenOrder(order, new TradingPair(symbols.symbolOf(order.ticker), counter));
      });
  }

  async cancelOrderById(_pair: TradingPair, orderId: string): Promise<void> {
    await this.#api.cancelOrder(Number(orderId));
  }

  async cancelOpenOrders(pair: TradingPair): Promise<string[]> {
    const [orders, ticker] = await Promise.all([this.#api.getOrders(), this.#tickerOf(pair)]);
    const matching = orders.filter(order => order.ticker === ticker);
    await Promise.all(matching.map(order => this.#api.cancelOrder(order.id)));
    return matching.map(order => `${order.id}`);
  }

  async getFills(pair: TradingPair): Promise<Fill[]> {
    const [history, accountInfo] = await Promise.all([
      this.#tickerOf(pair).then(ticker => this.#api.getHistoryOrders(ticker)),
      this.#accountInfo(),
    ]);
    return history
      .filter(item => item.order.id != null && item.order.status === Trading212OrderStatus.FILLED && item.fill)
      .map(item => Trading212BrokerMapper.toFilledOrder(item, pair, accountInfo.currencyCode));
  }

  async getFillByOrderId(pair: TradingPair, orderId: string): Promise<Fill | undefined> {
    const fills = await this.getFills(pair);
    return fills.find(fill => fill.order_id === orderId);
  }

  async getTradingRules(pair: TradingPair): Promise<TradingRules> {
    const instrument = (await this.#getSymbols()).instrumentOf(pair);

    if (!instrument) {
      throw new Error(`Could not find a Trading212 instrument for "${pair.asString('/')}".`);
    }

    if (instrument.currencyCode !== pair.counter) {
      throw new Error(`Instrument "${pair.base}" is quoted in "${instrument.currencyCode}", not "${pair.counter}".`);
    }

    return Trading212BrokerMapper.toTradingRules(instrument, pair);
  }

  async #tickerOf(pair: TradingPair): Promise<string> {
    return (await this.#getSymbols()).tickerOf(pair);
  }

  async getFeeRates(pair: TradingPair): Promise<FeeRate> {
    const accountInfo = await this.#accountInfo();
    /*
     * Compared against the primary currency on purpose, even though a Trading212 Invest account
     * can hold wallets in other currencies. Picking the wallet an order spends is an in-app
     * feature: neither order endpoint takes a currency, so an order placed through the API always
     * settles from the primary currency and always converts. A USD wallet sitting in a EUR account
     * does not change that.
     */
    const isCrossCurrency = accountInfo.currencyCode !== pair.counter;
    return {
      ...Trading212Broker.DEFAULT_FEE_RATES,
      ...(isCrossCurrency && {CURRENCY_CONVERSION_FEE: Trading212Broker.CURRENCY_CONVERSION_FEE_RATE}),
    };
  }

  /**
   * Trading212 debits a trade's fees in the wallet that settled it, which for an API-placed order
   * is the account's primary currency — not the instrument's.
   *
   * Confirmed against 184 live fills: every US-stock purchase settled `walletImpact.currency: EUR`
   * on a EUR account and carried its `CURRENCY_CONVERSION_FEE` in EUR (`-7.5 EUR` on an AMD buy,
   * `-1.5 EUR` on NUE), while EUR instruments settled at `fxRate: 1` with no fee at all.
   *
   * Do not be misled by the cash ledger, where a *manual* wallet conversion books its fee in the
   * currency acquired (`{"type":"FEE","amount":-0.6,"currency":"USD"}`). That is a different
   * operation from a trade, and reading it as the trade rule mislabels every fee on the account.
   *
   * A consequence: `getProfitableExitPrice` needs a `feeToCounterRate` here, because a EUR fee cannot
   * be added to a USD price.
   */
  protected override async getFeeAsset(_pair: TradingPair) {
    const accountInfo = await this.#accountInfo();
    return accountInfo.currencyCode;
  }

  protected override async submitOrder(pair: TradingPair, options: OrderOptions): Promise<PendingOrder> {
    if (options.sizeInCounter) {
      throw new Error('Notional (sizeInCounter) orders are not supported by the Trading212 public API.');
    }

    // Trading212 encodes side in the sign of `quantity`: positive = BUY, negative = SELL.
    const signedQuantity = options.side === OrderSide.SELL ? -Number(options.size) : Number(options.size);
    const instrument = (await this.#getSymbols()).instrumentOf(pair);
    const ticker = instrument?.ticker ?? pair.base;

    /*
     * `GOOD_TILL_CANCEL` rather than the `GTC` the limit endpoint takes: the stop endpoints answer
     * "Invalid payload" to the short spelling. A protective stop outlives the session it was placed
     * in, so expiring it at midnight would quietly leave the position unprotected overnight.
     */
    if (options.type === OrderType.STOP) {
      const order = await this.#api.placeStopOrder({
        quantity: signedQuantity,
        stopPrice: Number(options.stopPrice),
        ticker,
        timeValidity: Trading212StopTimeValidity.GOOD_TILL_CANCEL,
      });
      return Trading212BrokerMapper.toPendingOrder(order, pair, options);
    }

    if (options.type === OrderType.STOP_LIMIT) {
      const order = await this.#api.placeStopLimitOrder({
        limitPrice: Number(options.price),
        quantity: signedQuantity,
        stopPrice: Number(options.stopPrice),
        ticker,
        timeValidity: Trading212StopTimeValidity.GOOD_TILL_CANCEL,
      });
      return Trading212BrokerMapper.toPendingOrder(order, pair, options);
    }

    if (options.type === OrderType.LIMIT) {
      /*
       * Trading212 rejects GTC for stock limit orders ("Invalid payload"), so DAY is the only
       * time-in-force that works for them. The limit endpoint rejects `extendedHours` the same
       * way, whatever the instrument allows; only the market endpoint below accepts it.
       */
      const order = await this.#api.placeLimitOrder({
        limitPrice: Number(options.price),
        quantity: signedQuantity,
        ticker,
        timeValidity: Trading212TimeValidity.DAY,
      });
      return Trading212BrokerMapper.toPendingOrder(order, pair, options);
    }

    /*
     * Whether an instrument reaches the 24/5 venue is a property of the instrument: Apple trades
     * there, Rolls-Royce on the London exchange does not. Claiming it for one that does not have it
     * misdescribes the order, so the instrument's own answer is used and left out when unknown.
     */
    const order = await this.#api.placeMarketOrder({
      extendedHours: instrument?.extendedHours ?? undefined,
      quantity: signedQuantity,
      ticker,
    });
    return Trading212BrokerMapper.toPendingOrder(order, pair, options);
  }
}
