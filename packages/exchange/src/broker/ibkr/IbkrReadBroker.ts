import Big from 'big.js';
import {ms} from 'ms';
import type {
  Balance,
  ExchangeAvailableBalance,
  FeeEstimateOrder,
  FeeRate,
  Fill,
  Holding,
  OrderType,
  PendingOrder,
  TradingRules,
} from '../Broker.js';
import type {TradingPair} from '../TradingPair.js';
import {VenueBroker} from '../VenueBroker.js';
import {IbkrAPI} from './api/IbkrAPI.js';
import {resolveIbkrAccountId} from './IbkrAccountSelection.js';
import {IbkrBrokerMapper} from './IbkrBrokerMapper.js';
import type {IbkrBrokerOptions} from './IbkrBrokerOptions.js';
import {toAvailableCash} from './IbkrCashConversion.js';
import {IbkrConidResolver} from './IbkrConidResolver.js';
import {estimateIbkrFee} from './IbkrFeeEstimate.js';
import {ibkrFeeRates} from './IbkrFees.js';
import {IbkrGatewayHandle} from './IbkrGatewayHandle.js';
import {toIbkrFills} from './ibkrFills.js';
import {getCompleteIbkrLiveOrders, toOpenIbkrOrders} from './IbkrLiveOrders.js';
import {IbkrMarketData} from './IbkrMarketData.js';
import {getAllIbkrPositions} from './IbkrPortfolio.js';
import {verifyIbkrSession} from './IbkrSession.js';
import {toIbkrTradingRules} from './IbkrTradingRules.js';
import {readIbkrFill} from './readIbkrFill.js';

/** IBKR's smallest documented bar for the history endpoint. */
export const SMALLEST_INTERVAL_MS = ms('1m');

/** Everything {@link IbkrBroker} only reads: the session, the account, its orders and fees. */
export abstract class IbkrReadBroker extends VenueBroker {
  readonly api: IbkrAPI;
  protected readonly gateway: IbkrGatewayHandle | undefined;
  readonly #conids: IbkrConidResolver;
  readonly #options: IbkrBrokerOptions;
  /** Shared so a concurrent burst of calls selects the account once rather than racing. */
  #accountIdPromise?: Promise<string> | undefined;

  constructor(loggerName: string, options?: IbkrBrokerOptions) {
    const gateway = IbkrGatewayHandle.of(options);
    const api = new IbkrAPI({
      gatewayUrl: options?.gatewayUrl,
      ...(gateway ? {waitForSession: () => gateway.launch()} : {}),
    });
    const conids = new IbkrConidResolver(api);
    super(loggerName, options?.marketData ?? new IbkrMarketData({api, conids}));
    this.api = api;
    this.gateway = gateway;
    this.#conids = conids;
    this.#options = {...options};
  }

  getSmallestInterval(): number {
    return SMALLEST_INTERVAL_MS;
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
    return verifyIbkrSession(this.api, () => this.getAccountId());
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
      api: this.api,
      paper: this.#options.paper,
      requested: this.#options.accountId,
    });
    await this.gateway?.bindAccountId(accountId);
    this.#options.onAccountIdResolved?.(accountId);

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
    return IbkrBrokerMapper.toHoldings(await getAllIbkrPositions({accountId, api: this.api}));
  }

  /** The raw ledger and every page of positions, fetched together. */
  async #loadPortfolio() {
    const accountId = await this.getAccountId();
    const [ledger, positions] = await Promise.all([
      this.api.getLedger(accountId),
      getAllIbkrPositions({accountId, api: this.api}),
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
    const availableOf = (currency: string) =>
      new Big(balances.find(balance => balance.currency === currency)?.available ?? 0);

    return {
      base: availableOf(pair.base),
      counter: toAvailableCash(ledger, pair.counter) ?? availableOf(pair.counter),
    };
  }

  async getOpenOrders(pair: TradingPair): Promise<PendingOrder[]> {
    const conid = await this.getConid(pair);
    return toOpenIbkrOrders(await getCompleteIbkrLiveOrders(this.api), conid, pair);
  }

  async getFills(pair: TradingPair): Promise<Fill[]> {
    const [conid, feeAsset, trades] = await Promise.all([
      this.getConid(pair),
      this.getFeeAsset(pair),
      this.api.getTrades(),
    ]);

    return toIbkrFills(trades, conid, pair, feeAsset);
  }

  override async getFillByOrderId(pair: TradingPair, orderId: string): Promise<Fill | undefined> {
    return readIbkrFill(this.api, orderId, () => this.getFills(pair));
  }

  async getTradingRules(pair: TradingPair): Promise<TradingRules> {
    const conid = await this.getConid(pair);
    const info = await this.api.getContractInfoAndRules(conid);

    return toIbkrTradingRules(info, pair);
  }

  /**
   * IBKR's commission as a rate, which it is not. Prefer {@link estimateFee}.
   *
   * @see {@link ibkrFeeRates}
   */
  async getFeeRates(pair: TradingPair): Promise<FeeRate> {
    const candle = await this.marketData.getLatestCandle(pair, SMALLEST_INTERVAL_MS);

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
      api: this.api,
      feeAsset: await this.getFeeAsset(pair),
      getAccountId: () => this.getAccountId(),
      getConid: target => this.getConid(target),
      getLatestClose: async () => new Big((await this.marketData.getLatestCandle(pair, SMALLEST_INTERVAL_MS)).close),
      notional,
      order,
      pair,
    });
  }
}
