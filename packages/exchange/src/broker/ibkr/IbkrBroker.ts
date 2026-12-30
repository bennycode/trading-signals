import Big from 'big.js';
import {ms} from 'ms';
import type {
  Balance,
  ExchangeAvailableBalance,
  FeeEstimateOrder,
  FeeRate,
  Fill,
  Holding,
  OrderOptions,
  PendingOrder,
  OrderType,
  TradingRules,
} from '../Broker.js';
import type {TradingPair} from '../TradingPair.js';
import {VenueBroker} from '../VenueBroker.js';
import {IbkrAPI} from './api/IbkrAPI.js';
import {IbkrTimeInForce} from './api/schema/OrderSchema.js';
import {IbkrBrokerMapper} from './IbkrBrokerMapper.js';
import type {IbkrGatewayState} from './gateway/IbkrGatewayState.js';
import {resolveIbkrAccountId} from './IbkrAccountSelection.js';
import {toAvailableCash, withCurrencyRow} from './IbkrCashConversion.js';
import {IbkrCurrencyResolver} from './IbkrCurrencyResolver.js';
import {createFillTopicId, startIbkrFillWatcher} from './IbkrFillWatcher.js';
import {mergeFills} from './ibkrFills.js';
import {getCompleteIbkrLiveOrders, isIbkrOrderWorking} from './IbkrLiveOrders.js';
import {getAllIbkrPositions} from './IbkrPortfolio.js';
import {estimateIbkrFee} from './IbkrFeeEstimate.js';
import type {IbkrBrokerOptions} from './IbkrBrokerOptions.js';
import {verifyIbkrSession} from './IbkrSession.js';
import {submitIbkrOrder} from './IbkrOrderSubmission.js';
import {toIbkrTradingRules} from './IbkrTradingRules.js';
import {ibkrFeeRates} from './IbkrFees.js';
import {IbkrConidResolver} from './IbkrConidResolver.js';
import {IbkrGatewayHandle} from './IbkrGatewayHandle.js';
import {IbkrMarketData} from './IbkrMarketData.js';

/**
 * Interactive Brokers, over the Web API served by the Client Portal Gateway.
 *
 * The gateway is a local process holding a logged-in session, so this class carries no
 * credentials — see {@link IbkrAPI}. Candles come from {@link IbkrMarketData}, which reads IBKR's
 * own history endpoint, unless another {@link MarketDataSource} is injected.
 *
 * @see https://www.interactivebrokers.com/docs/web-api/getting-started
 */
export class IbkrBroker extends VenueBroker {
  static readonly NAME = 'InteractiveBrokers';

  /** IBKR's smallest documented bar for the history endpoint. */
  static readonly SMALLEST_INTERVAL_MS = ms('1m');

  /** `getOpenOrders` polls this often when watching for fills. */
  static readonly ORDER_POLL_INTERVAL_MS = 5_000;

  /** How long {@link getFillByOrderId} waits for a filled order's executions to reach the trades feed. */
  static readonly FILL_PROPAGATION_TIMEOUT_MS = ms('90s');

  /** How often it re-asks the trades feed in the meantime. */
  static readonly FILL_PROPAGATION_POLL_MS = ms('3s');

  readonly #api: IbkrAPI;
  readonly #gateway: IbkrGatewayHandle | undefined;
  readonly #overnight: boolean;
  readonly #onAccountIdResolved?: ((accountId: string) => void) | undefined;
  readonly #timeInForce: typeof IbkrTimeInForce.DAY | typeof IbkrTimeInForce.GTC;
  readonly #conids: IbkrConidResolver;
  readonly #currencies: IbkrCurrencyResolver;
  /** Which environment the caller expects, checked against the session on first use. */
  readonly #paper?: boolean | undefined;

  /** What the caller asked for, if anything; the settled id lives in `#accountIdPromise`. */
  readonly #requestedAccountId?: string | undefined;

  /** Shared so a concurrent burst of calls selects the account once rather than racing. */
  #accountIdPromise?: Promise<string> | undefined;

  constructor(options?: IbkrBrokerOptions) {
    const gateway = IbkrGatewayHandle.of(options);
    const api = new IbkrAPI({
      gatewayUrl: options?.gatewayUrl,
      ...(gateway ? {waitForSession: () => gateway.launch()} : {}),
    });
    const conids = new IbkrConidResolver(api);
    super(IbkrBroker.NAME, options?.marketData ?? new IbkrMarketData({api, conids}));
    this.#api = api;
    this.#conids = conids;
    this.#gateway = gateway;
    this.#currencies = new IbkrCurrencyResolver({api: this.#api, getAccountId: () => this.getAccountId()});
    this.#overnight = options?.overnight ?? false;
    this.#onAccountIdResolved = options?.onAccountIdResolved;
    this.#timeInForce = options?.timeInForce ?? IbkrTimeInForce.GTC;
    this.#requestedAccountId = options?.accountId;
    this.#paper = options?.paper;
  }

  get api(): IbkrAPI {
    return this.#api;
  }

  /** Resolves when the gateway has a session; at once when it is not ours. @see {@link IbkrGatewayLauncher} */
  get ready(): Promise<void> {
    return this.#gateway?.launch() ?? Promise.resolve();
  }

  /** Gateway progress, for telling a caller what is being waited on; `undefined` when not ours. */
  get gatewayState(): IbkrGatewayState | undefined {
    return this.#gateway?.state;
  }

  getName(): string {
    return IbkrBroker.NAME;
  }

  getSmallestInterval(): number {
    return IbkrBroker.SMALLEST_INTERVAL_MS;
  }

  /**
   * The gateway exposes no server clock, so this never leaves the process — which is why
   * {@link verifyCredentials} is overridden rather than relying on the inherited probe.
   */
  async getTime(): Promise<string> {
    return new Date().toISOString();
  }

  /**
   * Confirms the gateway holds a usable session, since this broker carries no credentials.
   *
   * @see {@link verifyIbkrSession}
   */
  override async verifyCredentials(): Promise<void> {
    return verifyIbkrSession(this.#api, () => this.getAccountId());
  }

  /**
   * The account every call is scoped to. Discovered once from the gateway when the caller did not
   * name one, because a session already knows which account it serves.
   */
  async getAccountId(): Promise<string> {
    this.#accountIdPromise ??= this.#resolveAccountId();
    return this.#accountIdPromise;
  }

  async #resolveAccountId(): Promise<string> {
    const accountId = await resolveIbkrAccountId({
      api: this.#api,
      paper: this.#paper,
      requested: this.#requestedAccountId,
    });

    await this.#gateway?.bindAccountId(accountId);
    this.#onAccountIdResolved?.(accountId);

    return accountId;
  }

  /** Resolves a ticker to IBKR's numeric contract id, which every other endpoint is keyed by. */
  async getConid(pair: TradingPair): Promise<number> {
    return this.#conids.getConid(pair);
  }

  /**
   * Ledger cash and open positions, every page of them.
   *
   * Cash is reported per currency, exactly as IBKR holds it. What can actually be spent on one
   * pair is a different question, because IBKR converts as it fills — see
   * {@link getAvailableBalances}.
   */
  async listBalances(): Promise<Balance[]> {
    const {ledger, positions} = await this.#loadPortfolio();
    return IbkrBrokerMapper.toBalances(ledger, positions);
  }

  override async listHoldings(): Promise<Holding[]> {
    const accountId = await this.getAccountId();
    return IbkrBrokerMapper.toHoldings(await getAllIbkrPositions({accountId, api: this.#api}));
  }

  /** The raw ledger and every page of positions, fetched together. */
  async #loadPortfolio() {
    const accountId = await this.getAccountId();
    const [ledger, positions] = await Promise.all([
      this.#api.getLedger(accountId),
      getAllIbkrPositions({accountId, api: this.#api}),
    ]);
    return {ledger, positions};
  }

  /**
   * Overridden because a per-currency cash balance is not what IBKR lets an order spend.
   *
   * IBKR funds a USD trade out of a EUR balance by converting on the fly, so a EUR-funded
   * account can buy a US stock while its ledger shows no USD whatsoever. The inherited version
   * looks for a row in the counter currency, finds none, and reports zero — which an order-sizing
   * caller reads as "no buying power", so the strategy never buys.
   *
   * The counter side is therefore the account's whole settled cash expressed in that currency.
   * The base side keeps the inherited answer, since that one is a position in the instrument
   * rather than cash and no conversion applies.
   *
   * {@link toAvailableCash} declines to convert when the ledger cannot support it, and the
   * per-currency figure stands in that case — understating funds rather than overstating them.
   */
  override async getAvailableBalances(pair: TradingPair): Promise<ExchangeAvailableBalance> {
    const {ledger, positions} = await this.#loadPortfolio();
    const balances = IbkrBrokerMapper.toBalances(ledger, positions);
    const convertible = await withCurrencyRow({api: this.#api, currency: pair.counter, ledger});
    const availableOf = (currency: string) =>
      new Big(balances.find(balance => balance.currency === currency)?.available ?? 0);

    return {
      base: availableOf(pair.base),
      counter: toAvailableCash(convertible, pair.counter) ?? availableOf(pair.counter),
    };
  }

  async getOpenOrders(pair: TradingPair): Promise<PendingOrder[]> {
    const conid = await this.getConid(pair);
    const orders = await getCompleteIbkrLiveOrders(this.#api);

    return orders
      .filter(order => Number(order.conid) === conid && IbkrBrokerMapper.isLiveOrder(order))
      .map(order => IbkrBrokerMapper.toPendingOrder(order, pair))
      .filter((order): order is PendingOrder => order !== undefined);
  }

  async cancelOrderById(_pair: TradingPair, orderId: string): Promise<void> {
    const accountId = await this.getAccountId();
    await this.#api.cancelOrder(accountId, orderId);
  }

  async cancelOpenOrders(pair: TradingPair): Promise<string[]> {
    const openOrders = await this.getOpenOrders(pair);
    const cancelled: string[] = [];

    for (const order of openOrders) {
      await this.cancelOrderById(pair, order.id);
      cancelled.push(order.id);
    }

    return cancelled;
  }

  async getFills(pair: TradingPair): Promise<Fill[]> {
    const [conid, feeAsset, trades] = await Promise.all([
      this.getConid(pair),
      this.getFeeAsset(pair),
      this.#api.getTrades(),
    ]);

    return trades
      .filter(trade => Number(trade.conid) === conid)
      .map(trade => IbkrBrokerMapper.toFill(trade, pair, feeAsset))
      .filter((fill): fill is Fill => fill !== undefined)
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  }

  /**
   * IBKR splits a single order into one trade per execution, so the fills are merged back into
   * one: quantity-weighted average price, summed size and summed commission.
   *
   * Nothing is returned while the order is still working. A partially filled order already has
   * executions in `getTrades()`, and reporting those as the fill would break the
   * {@link Broker.getFillByOrderId} contract of `undefined` until an order is done — a caller
   * would read a four-share order as filled on its first share.
   *
   * A filled order's executions can lag in the trades feed by a minute or two after IBKR already
   * reports the order `Filled` — a live overnight fill showed up there about ninety seconds late.
   * Returning `undefined` in that window is not just a late answer: a caller that then checks the
   * open orders finds the order gone and reads "filled but no fill" as cancelled. So a `Filled`
   * order is re-asked until its executions land. A cancelled or rejected order is not: it has no
   * executions coming, and polling for them would hang every such call to the timeout.
   */
  async getFillByOrderId(pair: TradingPair, orderId: string): Promise<Fill | undefined> {
    const orders = await getCompleteIbkrLiveOrders(this.#api);
    const order = orders.find(candidate => String(candidate.orderId) === orderId);

    if (order && IbkrBrokerMapper.isLiveOrder(order)) {
      return undefined;
    }

    // A listed order that is done but not filled has no execution to wait for.
    if (order && order.status !== 'Filled') {
      return undefined;
    }

    const readFill = async () => mergeFills((await this.getFills(pair)).filter(fill => fill.order_id === orderId));

    // Only a confirmed fill is worth waiting on; an order aged out of the list gets a single read.
    if (order?.status !== 'Filled') {
      return readFill();
    }

    const deadline = Date.now() + IbkrBroker.FILL_PROPAGATION_TIMEOUT_MS;
    for (;;) {
      const fill = await readFill();
      if (fill || Date.now() >= deadline) {
        return fill;
      }
      await new Promise(resolve => setTimeout(resolve, IbkrBroker.FILL_PROPAGATION_POLL_MS));
    }
  }

  async getTradingRules(pair: TradingPair): Promise<TradingRules> {
    const conid = await this.getConid(pair);
    const info = await this.#api.getContractInfoAndRules(conid);

    return toIbkrTradingRules(info, pair);
  }

  /**
   * IBKR's commission as a rate, which it is not. Prefer {@link estimateFee}.
   *
   * @see {@link ibkrFeeRates}
   */
  async getFeeRates(pair: TradingPair): Promise<FeeRate> {
    const candle = await this.marketData.getLatestCandle(pair, IbkrBroker.SMALLEST_INTERVAL_MS);

    return ibkrFeeRates(new Big(candle.close));
  }

  /**
   * Asks IBKR what the order would cost, falling back to the schedule applied locally when there
   * is no session to ask.
   *
   * @see {@link estimateIbkrFee}
   */
  override async estimateFee(
    pair: TradingPair,
    /** Unused: IBKR bills the same commission whether the order is a limit or a market order. */
    _orderType: OrderType,
    notional: Big,
    order?: FeeEstimateOrder
  ): Promise<{commission: Big; currencyConversion: Big; total: Big; feeAsset: string}> {
    return estimateIbkrFee({
      api: this.#api,
      feeAsset: await this.getFeeAsset(pair),
      getAccountId: () => this.getAccountId(),
      getConid: target => this.getConid(target),
      getLatestClose: async () =>
        new Big((await this.marketData.getLatestCandle(pair, IbkrBroker.SMALLEST_INTERVAL_MS)).close),
      notional,
      order,
      pair,
    });
  }

  /**
   * Places an order and sees the confirmation dialogue through.
   *
   * IBKR answers a submission with either an accepted order, a rejection, or one or more
   * confirmation prompts (market closed, size warnings, and so on) that must be answered before
   * the order exists at all. Each answer can raise a further prompt, so this loops, with a cap so
   * an unexpected prompt cannot spin forever.
   */
  protected override async submitOrder(pair: TradingPair, options: OrderOptions): Promise<PendingOrder> {
    const [accountId, conid] = await Promise.all([this.getAccountId(), this.getConid(pair)]);

    return submitIbkrOrder({
      accountId,
      api: this.#api,
      conid,
      options,
      overnight: this.#overnight,
      pair,
      timeInForce: this.#timeInForce,
    });
  }

  /**
   * Polls for executions and emits each new one.
   *
   * The Web API does offer a WebSocket, but it needs its own session handshake and re-subscribes
   * on every reconnect; polling the trades endpoint covers the same ground for a strategy that
   * places an order and waits for its fill. Only executions seen after subscribing are emitted,
   * so a fresh watcher does not replay the day's history as if it had just happened.
   *
   * One event per completed order, with its executions merged, rather than one per execution:
   * see {@link startIbkrFillWatcher}.
   */
  async watchOrders(): Promise<string> {
    const topicId = createFillTopicId();

    const watcher = await startIbkrFillWatcher({
      api: this.#api,
      emit: fill => this.emit(topicId, fill),
      getFeeAsset: pair => this.getFeeAsset(pair),
      getQuoteCurrency: conid => this.#currencies.getQuoteCurrency(conid),
      isStillWorking: orderId => isIbkrOrderWorking(this.#api, orderId),
      pollIntervalMs: IbkrBroker.ORDER_POLL_INTERVAL_MS,
    });

    return this.topics.add(topicId, () => watcher.stop());
  }

  /**
   * Closes what this broker owns. The injected market-data source is left alone: its lifecycle
   * belongs to whoever constructed it, which may be several brokers sharing one feed.
   */
  override disconnect(): void {
    super.disconnect();
    this.#gateway?.stop();
  }
}
