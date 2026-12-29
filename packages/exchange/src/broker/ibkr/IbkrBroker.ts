import type {OrderOptions, PendingOrder} from '../Broker.js';
import type {TradingPair} from '../TradingPair.js';
import {IbkrTimeInForce} from './api/schema/OrderSchema.js';
import type {IbkrGatewayState} from './gateway/IbkrGatewayState.js';
import type {IbkrBrokerOptions} from './IbkrBrokerOptions.js';
import {IbkrCurrencyResolver} from './IbkrCurrencyResolver.js';
import {createFillTopicId, startIbkrFillWatcher} from './IbkrFillWatcher.js';
import {isIbkrOrderWorking} from './IbkrLiveOrders.js';
import {submitIbkrOrder} from './IbkrOrderSubmission.js';
import {IbkrReadBroker, SMALLEST_INTERVAL_MS} from './IbkrReadBroker.js';
import {FILL_PROPAGATION_POLL_MS, FILL_PROPAGATION_TIMEOUT_MS} from './readIbkrFill.js';

/**
 * Interactive Brokers, over the Web API served by the Client Portal Gateway.
 *
 * The gateway is a local process holding a logged-in session, so this class carries no
 * credentials — see {@link IbkrAPI}. Candles come from {@link IbkrMarketData}, which reads IBKR's
 * own history endpoint, unless another {@link MarketDataSource} is injected.
 *
 * @see https://www.interactivebrokers.com/docs/web-api/getting-started
 */
export class IbkrBroker extends IbkrReadBroker {
  static readonly NAME = 'InteractiveBrokers';
  static readonly SMALLEST_INTERVAL_MS = SMALLEST_INTERVAL_MS;
  static readonly FILL_PROPAGATION_TIMEOUT_MS = FILL_PROPAGATION_TIMEOUT_MS;
  static readonly FILL_PROPAGATION_POLL_MS = FILL_PROPAGATION_POLL_MS;

  /** `getOpenOrders` polls this often when watching for fills. */
  static readonly ORDER_POLL_INTERVAL_MS = 5_000;

  readonly #overnight: boolean;
  readonly #timeInForce: typeof IbkrTimeInForce.DAY | typeof IbkrTimeInForce.GTC;
  readonly #currencies: IbkrCurrencyResolver;

  constructor(options?: IbkrBrokerOptions) {
    super(IbkrBroker.NAME, options);
    this.#currencies = new IbkrCurrencyResolver({api: this.api, getAccountId: () => this.getAccountId()});
    this.#overnight = options?.overnight ?? false;
    this.#timeInForce = options?.timeInForce ?? IbkrTimeInForce.GTC;
  }

  /** Resolves when the gateway has a session; at once when it is not ours. @see {@link IbkrGatewayLauncher} */
  get ready(): Promise<void> {
    return this.gateway?.launch() ?? Promise.resolve();
  }

  /** Gateway progress, for telling a caller what is being waited on; `undefined` when not ours. */
  get gatewayState(): IbkrGatewayState | undefined {
    return this.gateway?.state;
  }

  getName(): string {
    return IbkrBroker.NAME;
  }

  async cancelOrderById(_pair: TradingPair, orderId: string): Promise<void> {
    const accountId = await this.getAccountId();
    await this.api.cancelOrder(accountId, orderId);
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

  /**
   * Places an order and sees the confirmation dialogue through.
   *
   * IBKR answers a submission with either an accepted order, a rejection, or one or more
   * confirmation prompts (market closed, size warnings, and so on) that must be answered before
   * the order exists at all. Each answer can raise a further prompt, so this loops, with a cap so
   * an unexpected prompt cannot spin forever.
   */
  protected async submitOrder(pair: TradingPair, options: OrderOptions): Promise<PendingOrder> {
    const [accountId, conid] = await Promise.all([this.getAccountId(), this.getConid(pair)]);

    return submitIbkrOrder({
      accountId,
      api: this.api,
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
      api: this.api,
      emit: fill => this.emit(topicId, fill),
      getFeeAsset: pair => this.getFeeAsset(pair),
      getQuoteCurrency: conid => this.#currencies.getQuoteCurrency(conid),
      isStillWorking: orderId => isIbkrOrderWorking(this.api, orderId),
      pollIntervalMs: IbkrBroker.ORDER_POLL_INTERVAL_MS,
    });

    return this.topics.add(topicId, () => watcher.stop());
  }

  override disconnect(): void {
    super.disconnect();
    this.gateway?.stop();
  }
}
