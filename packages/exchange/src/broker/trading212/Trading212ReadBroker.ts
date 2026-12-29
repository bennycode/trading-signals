import Big from 'big.js';
import {
  OrderPosition,
  type Balance,
  type ExchangeAvailableBalance,
  type FeeRate,
  type Fill,
  type Holding,
  type PendingOrder,
  type TradingRules,
} from '../Broker.js';
import type {MarketDataSource} from '../MarketDataSource.js';
import {TradingPair} from '../TradingPair.js';
import {VenueBroker} from '../VenueBroker.js';
import {Trading212API} from './api/Trading212API.js';
import type {Instrument} from './api/schema/InstrumentSchema.js';
import {InstrumentLists} from './InstrumentLists.js';
import {isIdentifiedFill} from './orderOutcomes.js';
import {remembered} from './remembered.js';
import {Trading212BrokerMapper} from './Trading212BrokerMapper.js';
import {trading212FeeRates} from './trading212Fees.js';
import {isSizedOrder} from './trading212Orders.js';
import {Trading212Rates} from './Trading212Rates.js';
import type {Trading212Symbols} from './Trading212Symbols.js';
import {toTradingRulesOf} from './trading212TradingRules.js';

/** Everything {@link Trading212Broker} only reads: instruments, the account, its orders and fees. */
export abstract class Trading212ReadBroker extends VenueBroker {
  protected readonly api: Trading212API;
  protected readonly environment: 'demo' | 'live';
  /**
   * The account's id and currency, which never change, read once: Trading212 answers it once per 30
   * seconds, so asking on every balance read held each read up past any reasonable wait.
   */
  protected readonly accountInfo = remembered(() => this.api.getAccountInfo());
  readonly #rates: Trading212Rates;

  constructor(
    loggerName: string,
    options: {apiKey: string; apiSecret: string; marketData: MarketDataSource; usePaperTrading: boolean}
  ) {
    super(loggerName, options.marketData);
    this.api = new Trading212API(options);
    this.environment = options.usePaperTrading ? 'demo' : 'live';
    this.#rates = new Trading212Rates(this.api);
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
    await this.api.getAccountCash();
  }

  override async toSymbolPair(pair: TradingPair): Promise<TradingPair> {
    return (await this.getSymbols()).pairOf(pair);
  }

  protected override async marketPair(pair: TradingPair): Promise<TradingPair> {
    return (await this.getSymbols()).marketPairOf(pair);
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
  protected getSymbols(): Promise<Trading212Symbols> {
    return this.#instrumentList().symbols;
  }

  #instrumentList() {
    return InstrumentLists.of(this.environment, () => this.api.getInstruments());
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
    const [positions, symbols] = await Promise.all([this.api.getEquityPositions(), this.getSymbols()]);
    return positions.map(position => ({
      ...Trading212BrokerMapper.toHolding(position),
      symbol: symbols.symbolOf(position.instrument.ticker),
    }));
  }

  async #readBalances(): Promise<{balances: Balance[]; currency: string}> {
    const [positions, cash, accountInfo, symbols] = await Promise.all([
      this.api.getPositions(),
      this.api.getAccountCash(),
      this.accountInfo(),
      this.getSymbols(),
    ]);

    const balances = positions.map(position => ({
      ...Trading212BrokerMapper.toBalance(position),
      currency: symbols.symbolOf(position.ticker),
    }));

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
    const [orders, ticker] = await Promise.all([this.api.getOrders(), this.tickerOf(pair)]);
    return orders
      .filter(isSizedOrder)
      .filter(order => order.ticker === ticker)
      .map(order => Trading212BrokerMapper.toOpenOrder(order, pair));
  }

  /** Leaves out orders for an amount of money, for the reason given in {@link getOpenOrders}. */
  override async listOpenOrders(): Promise<PendingOrder[]> {
    const [orders, symbols, {currencyCode}] = await Promise.all([
      this.api.getOrders(),
      this.getSymbols(),
      this.accountInfo(),
    ]);
    return orders.filter(isSizedOrder).map(order => {
      const counter = symbols.currencyOf(order.ticker) ?? currencyCode;
      return Trading212BrokerMapper.toOpenOrder(order, new TradingPair(symbols.symbolOf(order.ticker), counter));
    });
  }

  async getFills(pair: TradingPair): Promise<Fill[]> {
    const [history, accountInfo] = await Promise.all([
      this.tickerOf(pair).then(ticker => this.api.getHistoryOrders(ticker)),
      this.accountInfo(),
    ]);
    return history
      .filter(isIdentifiedFill)
      .map(item => Trading212BrokerMapper.toFilledOrder(item, pair, accountInfo.currencyCode));
  }

  async getTradingRules(pair: TradingPair): Promise<TradingRules> {
    return toTradingRulesOf((await this.getSymbols()).instrumentOf(pair), pair);
  }

  protected async tickerOf(pair: TradingPair): Promise<string> {
    return (await this.getSymbols()).tickerOf(pair);
  }

  async getFeeRates(pair: TradingPair): Promise<FeeRate> {
    const {currencyCode} = await this.accountInfo();
    return trading212FeeRates(currencyCode, pair);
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
    const accountInfo = await this.accountInfo();
    return accountInfo.currencyCode;
  }
}
