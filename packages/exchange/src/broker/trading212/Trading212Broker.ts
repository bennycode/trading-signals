import {randomUUID} from 'node:crypto';
import Big from 'big.js';
import {ms} from 'ms';
import {
  Broker,
  OrderPosition,
  OrderSide,
  OrderType,
  type Balance,
  type Candle,
  type CandleImportRequest,
  type ExchangeAvailableBalance,
  type FeeRate,
  type Fill,
  type Holding,
  type LimitOrderOptions,
  type MarketOrderOptions,
  type OrderOptions,
  type PendingLimitOrder,
  type PendingMarketOrder,
  type PendingStopLimitOrder,
  type PendingStopOrder,
  type StopLimitOrderOptions,
  type StopOrderOptions,
  type PendingOrder,
  type TradingRules,
} from '../Broker.js';
import {TradingPair} from '../TradingPair.js';
import type {CandleFeed, MarketDataSource} from '../MarketDataSource.js';
import {Trading212API} from './api/Trading212API.js';
import type {Instrument} from './api/schema/InstrumentSchema.js';
import {Trading212OrderStatus, Trading212StopTimeValidity, Trading212TimeValidity} from './api/schema/OrderSchema.js';
import {Trading212BrokerMapper} from './Trading212BrokerMapper.js';
import {watchTrading212Fills} from './Trading212FillWatch.js';
import {InstrumentLists} from './InstrumentLists.js';
import {remembered} from './remembered.js';
import type {Trading212Symbols} from './Trading212Symbols.js';

export class Trading212Broker extends Broker implements CandleFeed {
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

  /**
   * Trading212's documented rate for currency-conversion fees on cross-currency trades
   * (~0.15% per leg). The actual amount on each fill comes back via
   * `fill.walletImpact.taxes[].quantity` and may vary slightly with the FX rate of the day.
   *
   * @see https://helpcentre.trading212.com/hc/en-us/articles/360008842317
   */
  /** How many pages of order history are searched for a fill that tells an exchange rate. */
  static readonly FX_HISTORY_PAGES = 5;

  /** How long an exchange rate is reused, since the endpoints it comes from allow few requests. */
  static readonly FX_RATE_TTL_MS = 60_000;

  /** How long a balance read waits for an exchange rate before it reports no cash to buy with. */
  static readonly FX_RATE_WAIT_MS = 10_000;

  /** How old a fill may be for its exchange rate to still count as today's. */
  static readonly FX_FILL_MAX_AGE_MS = 7 * 24 * 60 * 60_000;

  static readonly CURRENCY_CONVERSION_FEE_RATE = new Big(0.0015);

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
  /** The call that leaves each fill watch, by topic. */
  readonly #orderWatchers = new Map<string, () => void>();
  readonly #marketData: MarketDataSource;
  /** Exchange rates by currency: shared while being looked up, then kept for a minute. */
  readonly #rates = new Map<string, {at?: number; rate: Promise<Big>}>();
  readonly #candleListenerByTopic = new Map<string, (candle: unknown) => void>();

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
    super(Trading212Broker.NAME);
    this.#api = new Trading212API(options);
    this.#environment = options.usePaperTrading ? 'demo' : 'live';
    // The secret too, so a broker with new credentials never joins a poll still asking with the old ones.
    this.#pollKey = `${this.#environment}:${options.apiKey}:${options.apiSecret}`;
    this.#marketData = options.marketData;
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

  async #marketPair(pair: TradingPair): Promise<TradingPair> {
    return (await this.#getSymbols()).marketPairOf(pair);
  }

  async getCandles(pair: TradingPair, request: CandleImportRequest): Promise<Candle[]> {
    return this.#marketData.getCandles(await this.#marketPair(pair), request);
  }

  async getLatestCandle(pair: TradingPair, intervalInMillis: number): Promise<Candle> {
    return this.#marketData.getLatestCandle(await this.#marketPair(pair), intervalInMillis);
  }

  async getRecentCandles(pair: TradingPair, count: number, intervalInMillis: number): Promise<Candle[]> {
    return this.#marketData.getRecentCandles(await this.#marketPair(pair), count, intervalInMillis);
  }

  /** Keyed by the pairs asked for, not by the tickers the data source was asked with. */
  async getRecentCandlesForPairs(
    pairs: readonly TradingPair[],
    count: number,
    intervalInMillis: number
  ): Promise<Map<string, Candle[]>> {
    const symbols = await this.#getSymbols();
    const asked = pairs.map(pair => ({pair, ticker: symbols.marketPairOf(pair)}));
    const byTicker = await this.#marketData.getRecentCandlesForPairs(
      asked.map(({ticker}) => ticker),
      count,
      intervalInMillis
    );
    const byPair = new Map<string, Candle[]>();
    for (const {pair, ticker} of asked) {
      const candles = byTicker.get(ticker.asString('/'));
      if (candles) {
        byPair.set(pair.asString('/'), candles);
      }
    }
    return byPair;
  }

  async watchCandles(pair: TradingPair, intervalInMillis: number, openTimeInISO: string) {
    const topicId = await this.#marketData.watchCandles(await this.#marketPair(pair), intervalInMillis, openTimeInISO);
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
    this.#orderWatchers.set(topicId, leave);
    return topicId;
  }

  unwatchOrders(topicId: string): void {
    this.#orderWatchers.get(topicId)?.();
    this.#orderWatchers.delete(topicId);
    this.removeAllListeners(topicId);
  }

  disconnect(): void {
    for (const topicId of [...this.#orderWatchers.keys()]) {
      this.unwatchOrders(topicId);
    }

    /*
     * Tear down active candle subscriptions. The injected `marketData` itself is owned
     * by the caller and intentionally not disconnected here — but the forwarders,
     * listeners, and remote topic subscriptions that this broker registered against it
     * do need cleanup. Snapshot the keys so `unwatchCandles` can mutate the map safely.
     */
    for (const topicId of [...this.#candleListenerByTopic.keys()]) {
      this.unwatchCandles(topicId);
    }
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
    if (pair.counter === currency) {
      return {base, counter: cash};
    }
    if (cash.eq(0)) {
      return {base, counter: cash};
    }
    // A rate that is missing or slow leaves buys without cash, never sells without their shares.
    const rate = await this.#rate(pair.counter, currency).catch((error: unknown) => {
      console.warn(error instanceof Error ? error.message : error);
      return new Big(0);
    });
    return {base, counter: cash.times(rate).div(Trading212Broker.CURRENCY_CONVERSION_FEE_RATE.plus(1))};
  }

  /**
   * The rate into the currency, shared while it is looked up and then kept for a minute, found or not:
   * a lookup that finds nothing reads several pages of history, whose quota the fill watcher needs.
   */
  #rate(currency: string, accountCurrency: string): Promise<Big> {
    const known = this.#rates.get(currency);
    if (known && (known.at === undefined || Date.now() - known.at < Trading212Broker.FX_RATE_TTL_MS)) {
      return known.rate;
    }
    let timer: NodeJS.Timeout | undefined;
    const slow = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`Trading212 took too long to tell the rate into ${currency}.`)),
        Trading212Broker.FX_RATE_WAIT_MS
      );
    });
    const entry: {at?: number; rate: Promise<Big>} = {
      rate: Promise.race([this.#rateTo(currency, accountCurrency), slow]).finally(() => clearTimeout(timer)),
    };
    this.#rates.set(currency, entry);
    const settled = () => {
      entry.at = Date.now();
    };
    entry.rate.then(settled, settled);
    return entry.rate;
  }

  /**
   * How much of the currency one unit of the account currency buys. The API has no rate endpoint:
   * a position held in the currency gives today's rate by its value in both, and without one the
   * latest fill in the currency gives the rate it settled at.
   */
  async #rateTo(currency: string, accountCurrency: string): Promise<Big> {
    const positions = await this.#api.getEquityPositions();
    const held = positions.find(
      position => position.instrument.currency === currency && position.walletImpact.currentValue > 0
    );
    if (held) {
      return new Big(held.quantity).times(held.currentPrice).div(held.walletImpact.currentValue);
    }
    let nextPath: string | undefined;
    // ponytail: a few pages of history at most, since the endpoint allows 20 requests a minute.
    for (let page = 0; page < Trading212Broker.FX_HISTORY_PAGES; page++) {
      const {items, nextPagePath} = await this.#api.getHistoryOrdersPage({nextPath});
      for (const {fill, order} of items) {
        const recent = Date.now() - new Date(fill?.filledAt ?? 0).getTime() < Trading212Broker.FX_FILL_MAX_AGE_MS;
        const rate =
          order?.instrument?.currency === currency && recent
            ? Trading212BrokerMapper.toFxRate(fill, accountCurrency)
            : undefined;
        if (rate) {
          return rate;
        }
      }
      if (!nextPagePath) {
        break;
      }
      nextPath = nextPagePath;
    }
    throw new Error(`Trading212 gives no rate to convert the account's cash into ${currency}.`);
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

  protected override async placeOrder(pair: TradingPair, options: LimitOrderOptions): Promise<PendingLimitOrder>;
  protected override async placeOrder(pair: TradingPair, options: MarketOrderOptions): Promise<PendingMarketOrder>;
  protected override async placeOrder(pair: TradingPair, options: StopOrderOptions): Promise<PendingStopOrder>;
  protected override async placeOrder(
    pair: TradingPair,
    options: StopLimitOrderOptions
  ): Promise<PendingStopLimitOrder>;
  protected override async placeOrder(pair: TradingPair, options: OrderOptions): Promise<PendingOrder> {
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
