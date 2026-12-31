import axios, {type AxiosDefaults, type AxiosInstance} from 'axios';
import {z} from 'zod';
import {retry} from '../../../util/retry.js';
import {readOrderResponse} from '../../AmbiguousOrderError.js';
import {nextQuantityPrecision, quantityLeavingMinimum, truncateToPrecision} from './quantityPrecision.js';
import {simplifyError} from '../../../util/simplifyError.js';
import {AccountCashSchema, AccountInfoSchema} from './schema/AccountSchema.js';
import {TransactionPageSchema, type Transaction} from './schema/TransactionSchema.js';
import {HistoryOrderPageSchema, type HistoryOrder} from './schema/HistoryOrderSchema.js';
import {ExchangeSchema} from './schema/ExchangeSchema.js';
import {InstrumentSchema} from './schema/InstrumentSchema.js';
import {
  OrderSchema,
  PlaceLimitOrderRequestSchema,
  PlaceMarketOrderRequestSchema,
  PlaceStopLimitOrderRequestSchema,
  PlaceStopOrderRequestSchema,
  type PlaceLimitOrderRequest,
  type PlaceMarketOrderRequest,
  type PlaceStopLimitOrderRequest,
  type PlaceStopOrderRequest,
} from './schema/OrderSchema.js';
import {EquityPositionSchema, PositionSchema} from './schema/PositionSchema.js';

/** Trading212 throttles order placement to one request every two seconds, 429 beyond it. */
const ORDER_THROTTLE_MS = 2_000;
const URL = {
  ACCOUNT_CASH: '/api/v0/equity/account/cash',
  ACCOUNT_INFO: '/api/v0/equity/account/info',
  HISTORY_ORDERS: '/api/v0/equity/history/orders',
  HISTORY_TRANSACTIONS: '/api/v0/history/transactions',
  METADATA_EXCHANGES: '/api/v0/equity/metadata/exchanges',
  METADATA_INSTRUMENTS: '/api/v0/equity/metadata/instruments',
  ORDERS: '/api/v0/equity/orders',
  ORDERS_LIMIT: '/api/v0/equity/orders/limit',
  ORDERS_MARKET: '/api/v0/equity/orders/market',
  ORDERS_STOP: '/api/v0/equity/orders/stop',
  ORDERS_STOP_LIMIT: '/api/v0/equity/orders/stop_limit',
  PORTFOLIO: '/api/v0/equity/portfolio',
  POSITIONS: '/api/v0/equity/positions',
} as const;

/**
 * The `@retry` delay on each method is calibrated to Trading212's documented rate limit
 * for that endpoint.
 *
 * @see https://t212public-api-docs.redoc.ly/
 */
export class Trading212API {
  static readonly URL = URL;

  static readonly URL_LIVE = 'https://live.trading212.com';
  static readonly URL_DEMO = 'https://demo.trading212.com';

  readonly #httpClient: AxiosInstance;
  /** When each order endpoint last refused an order: a refusal uses up the throttle like a placement does. */
  readonly #refusedAt = new Map<string, number>();

  constructor(options: {apiKey: string; apiSecret: string; usePaperTrading: boolean}) {
    this.#httpClient = axios.create({
      baseURL: options.usePaperTrading ? Trading212API.URL_DEMO : Trading212API.URL_LIVE,
    });

    const credentials = Buffer.from(`${options.apiKey}:${options.apiSecret}`).toString('base64');

    this.#httpClient.interceptors.request.use(config => {
      config.headers.set('Authorization', `Basic ${credentials}`);
      return config;
    });

    simplifyError(this.#httpClient);
  }

  get defaults(): AxiosDefaults {
    return this.#httpClient.defaults;
  }

  get interceptors() {
    return this.#httpClient.interceptors;
  }

  /** @see https://t212public-api-docs.redoc.ly/#operation/accountCash */
  @retry({delayMs: 2_000})
  async getAccountCash() {
    const response = await this.#httpClient.get(URL.ACCOUNT_CASH);
    return AccountCashSchema.parse(response.data);
  }

  /** @see https://t212public-api-docs.redoc.ly/#operation/account */
  @retry({delayMs: 30_000})
  async getAccountInfo() {
    const response = await this.#httpClient.get(URL.ACCOUNT_INFO);
    return AccountInfoSchema.parse(response.data);
  }

  /** @see https://t212public-api-docs.redoc.ly/#operation/portfolio */
  @retry({delayMs: 5_000})
  async getPositions() {
    const response = await this.#httpClient.get(URL.PORTFOLIO);
    return z.array(PositionSchema).parse(response.data);
  }

  /**
   * Open positions, each valued in the account currency as well as the instrument's, which is the
   * only live exchange rate the API gives.
   * @see https://docs.trading212.com/api/positions
   */
  @retry({delayMs: 5_000})
  async getEquityPositions() {
    const response = await this.#httpClient.get(URL.POSITIONS);
    return z.array(EquityPositionSchema).parse(response.data);
  }

  /** @see https://t212public-api-docs.redoc.ly/#operation/positionByTicker */
  @retry()
  async getPositionByTicker(ticker: string) {
    const response = await this.#httpClient.get(`${URL.PORTFOLIO}/${ticker}`);
    return PositionSchema.parse(response.data);
  }

  /** @see https://t212public-api-docs.redoc.ly/#operation/orders */
  @retry({delayMs: 5_000})
  async getOrders() {
    const response = await this.#httpClient.get(URL.ORDERS);
    return z.array(OrderSchema).parse(response.data);
  }

  /** @see https://t212public-api-docs.redoc.ly/#operation/orderById */
  @retry({delayMs: 1_000})
  async getOrderById(id: number) {
    const response = await this.#httpClient.get(`${URL.ORDERS}/${id}`);
    return OrderSchema.parse(response.data);
  }

  /** @see https://t212public-api-docs.redoc.ly/#operation/cancelOrder */
  @retry()
  async cancelOrder(id: number): Promise<void> {
    await this.#httpClient.delete(`${URL.ORDERS}/${id}`);
  }

  /** Trading212 has no client order id to deduplicate a second POST. */
  async #postOrder(
    url: string,
    order: PlaceMarketOrderRequest | PlaceLimitOrderRequest | PlaceStopOrderRequest | PlaceStopLimitOrderRequest
  ) {
    const context = {operation: `Trading212 order for ${order.ticker}`};
    let attempt = order;
    let leavesMinimum = false;

    for (;;) {
      const wait = (this.#refusedAt.get(url) ?? 0) + ORDER_THROTTLE_MS - Date.now();
      if (wait > 0) {
        await new Promise(resolve => setTimeout(resolve, wait));
      }
      try {
        return await readOrderResponse(this.#httpClient.post(url, attempt), OrderSchema, context);
      } catch (error) {
        this.#refusedAt.set(url, Date.now());
        /*
         * The quantity carried more decimals than this instrument allows. Sending it again is safe
         * because `readOrderResponse` rethrows only the venue's own refusal, which it answered
         * without acting; every other outcome arrives as an `AmbiguousOrderError` instead.
         */
        // Only a stop: it protects better one share short than not at all, while a sale by hand should say so.
        const smaller =
          'stopPrice' in attempt && !leavesMinimum ? quantityLeavingMinimum(error, attempt.quantity) : undefined;
        if (smaller !== undefined) {
          leavesMinimum = true;
          attempt = {...attempt, quantity: smaller};
          continue;
        }

        const precision = nextQuantityPrecision(error, attempt.quantity);
        if (precision === undefined) {
          throw error;
        }

        const quantity = truncateToPrecision(attempt.quantity, precision);
        // An unchanged quantity would only be refused again, and an empty one would guard nothing.
        if (quantity === attempt.quantity || quantity === 0) {
          throw error;
        }

        attempt = {...attempt, quantity};
      }
    }
  }

  /** @see https://t212public-api-docs.redoc.ly/#operation/placeMarketOrder */
  async placeMarketOrder(request: PlaceMarketOrderRequest) {
    return this.#postOrder(URL.ORDERS_MARKET, PlaceMarketOrderRequestSchema.parse(request));
  }

  /** @see https://t212public-api-docs.redoc.ly/#operation/placeLimitOrder */
  async placeLimitOrder(request: PlaceLimitOrderRequest) {
    return this.#postOrder(URL.ORDERS_LIMIT, PlaceLimitOrderRequestSchema.parse(request));
  }

  /**
   * Places the resting protective exit: once the last traded price reaches `stopPrice`, Trading212
   * sends a market order, so the trigger is a decision point and not the price it fills at.
   *
   * @see https://docs.trading212.com/api/orders/placestoporder_1
   */
  async placeStopOrder(request: PlaceStopOrderRequest) {
    return this.#postOrder(URL.ORDERS_STOP, PlaceStopOrderRequestSchema.parse(request));
  }

  /**
   * Like {@link placeStopOrder}, but the triggered order carries a limit, so a market that gaps
   * through both prices leaves it resting and the position unprotected.
   *
   * @see https://docs.trading212.com/api/orders/placestoplimitorder
   */
  async placeStopLimitOrder(request: PlaceStopLimitOrderRequest) {
    return this.#postOrder(URL.ORDERS_STOP_LIMIT, PlaceStopLimitOrderRequestSchema.parse(request));
  }

  /**
   * The venues behind the instruments: an instrument names a working schedule, and the schedule
   * belongs to an exchange.
   *
   * @see https://t212public-api-docs.redoc.ly/#operation/exchanges
   */
  @retry({delayMs: 30_000})
  async getExchanges() {
    const response = await this.#httpClient.get(URL.METADATA_EXCHANGES);
    return z.array(ExchangeSchema).parse(response.data);
  }

  /** @see https://t212public-api-docs.redoc.ly/#operation/instruments */
  @retry({delayMs: 50_000})
  async getInstruments() {
    const response = await this.#httpClient.get(URL.METADATA_INSTRUMENTS);
    return z.array(InstrumentSchema).parse(response.data);
  }

  /**
   * Fetches a single page of historical orders. Used by the polling order watcher to avoid
   * re-downloading the entire history every tick. Pass a `nextPath` (from a previous page's
   * `nextPagePath`) to continue paging.
   *
   * @see https://t212public-api-docs.redoc.ly/#operation/orders_1
   */
  @retry({delayMs: 60_000})
  async getHistoryOrdersPage(options?: {nextPath?: string | undefined; ticker?: string | undefined}) {
    if (options?.nextPath) {
      const response = await this.#httpClient.get(options.nextPath);
      return HistoryOrderPageSchema.parse(response.data);
    }
    const params: Record<string, string> = {limit: '50'};
    if (options?.ticker) {
      params.ticker = options.ticker;
    }
    const response = await this.#httpClient.get(URL.HISTORY_ORDERS, {params});
    return HistoryOrderPageSchema.parse(response.data);
  }

  /**
   * One page of the cash ledger. The only endpoint that names a currency, so the only way to see
   * a wallet other than the account's primary one.
   *
   * @see https://t212public-api-docs.redoc.ly/#operation/transactions
   */
  @retry({delayMs: 60_000})
  async getTransactionsPage(options?: {nextPath?: string | undefined}) {
    if (options?.nextPath) {
      const response = await this.#httpClient.get(options.nextPath);
      return TransactionPageSchema.parse(response.data);
    }
    const response = await this.#httpClient.get(URL.HISTORY_TRANSACTIONS, {params: {limit: '50'}});
    return TransactionPageSchema.parse(response.data);
  }

  /**
   * The whole cash ledger, newest first, auto-paginated. Undecorated on purpose: each page goes
   * through {@link getTransactionsPage}, so a transient failure retries that page rather than
   * restarting the walk.
   *
   * These are cash movements only — deposits, withdrawals, fees and interest. Trades are absent,
   * so this cannot be replayed into wallet balances; see {@link TransactionSchema}.
   *
   * @see https://t212public-api-docs.redoc.ly/#operation/transactions
   */
  async getTransactions(options?: {maxPages?: number}): Promise<Transaction[]> {
    const maxPages = options?.maxPages ?? 20;
    const items: Transaction[] = [];
    let nextPath: string | undefined = undefined;
    let pages = 0;

    do {
      const page = await this.getTransactionsPage({nextPath});
      items.push(...page.items);
      nextPath = page.nextPagePath ?? undefined;
      pages += 1;
    } while (nextPath && pages < maxPages);

    return items;
  }

  /**
   * Fetches all historical orders (auto-paginates via `nextPagePath`). Deliberately not decorated
   * with `@retry` - each page is fetched through {@link getHistoryOrdersPage}, so a transient
   * failure retries only the affected page instead of restarting the whole pagination.
   *
   * @see https://t212public-api-docs.redoc.ly/#operation/orders_1
   */
  async getHistoryOrders(ticker?: string): Promise<HistoryOrder[]> {
    const items: HistoryOrder[] = [];
    let nextPath: string | undefined = undefined;

    do {
      const page = await this.getHistoryOrdersPage({nextPath, ticker});
      items.push(...page.items);
      nextPath = page.nextPagePath ?? undefined;
    } while (nextPath);

    return items;
  }
}
