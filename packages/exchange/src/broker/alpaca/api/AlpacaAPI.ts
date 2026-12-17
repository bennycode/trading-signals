import axios, {type AxiosError} from 'axios';
import axiosRetry from 'axios-retry';
import {ms} from 'ms';
import {AccountSchema} from './schema/AccountSchema.js';
import {AssetSchema} from './schema/AssetSchema.js';
import {BarsResponseSchema, LatestBarsResponseSchema} from './schema/BarSchema.js';
import {ClockSchema} from './schema/ClockSchema.js';
import {NewsResponseSchema} from './schema/NewsSchema.js';
import {OrderCommitmentSchema, OrderSchema, type AlpacaAssetClass} from './schema/OrderSchema.js';
import {PositionSchema} from './schema/PositionSchema.js';
import {readOrderResponse} from '../../AmbiguousOrderError.js';
import {simplifyError} from '../../../util/simplifyError.js';
import {SimplifiedHttpError} from '../../../util/SimplifiedHttpError.js';
import {SnapshotsResponseSchema} from './schema/SnapshotSchema.js';
import {z} from 'zod';

function hasResponseCode(error: AxiosError): error is AxiosError<{code: number}> {
  const data = error.response?.data;
  return !!data && typeof data === 'object' && 'code' in data && typeof data.code === 'number';
}

/**
 * Alpaca Error Code 40310100 meant the order was forbidden because it would trigger a
 * Pattern Day Trader (PDT) violation. FINRA retired the PDT rule on 2026-06-04 in favour of
 * an intraday margin framework, so this rejection should no longer occur for that reason.
 * The check is kept because Alpaca may still return the code.
 *
 * @see https://alpaca.markets/blog/finra-retires-the-pdt-rule-introducing-alpacas-new-intraday-margin-framework/
 */
function isPatternDayTrader(error: AxiosError) {
  return hasResponseCode(error) && error.response?.data.code === 40310100;
}

/**
 * Alpaca Error Code 40310000 means the account is not allowed to short (you must have
 * $2,000 or more account equity.).
 *
 * @see https://docs.alpaca.markets/us/docs/margin-and-short-selling
 */
function isNotAllowedToShort(error: AxiosError) {
  return hasResponseCode(error) && error.response?.data.code === 40310000;
}

export function shouldRetryAlpacaRequest(error: AxiosError) {
  if (isPatternDayTrader(error)) {
    return false;
  }
  if (isNotAllowedToShort(error)) {
    return false;
  }
  // A network failure alone cannot justify replaying a submission or replacement.
  return axiosRetry.isIdempotentRequestError(error);
}

export class AlpacaAPI {
  /**
   * Unadjusted, a 2:1 split reads as a 50% crash to every indicator. Dividends are left out on
   * purpose: each new payout rewrites past prices, so a cached series drifts and a backtest stops
   * being reproducible.
   */
  static readonly CONTINUOUS_PRICE_ADJUSTMENT = 'split,spin-off';

  readonly #tradingClient;
  readonly #marketDataClient;

  constructor(options: {apiKey: string; apiSecret: string; usePaperTrading: boolean}) {
    const headers = {
      'APCA-API-KEY-ID': options.apiKey,
      'APCA-API-SECRET-KEY': options.apiSecret,
    };

    const retryConfig: Parameters<typeof axiosRetry>[1] = {
      retries: 20,
      retryCondition: shouldRetryAlpacaRequest,
      retryDelay: retryCount => {
        return retryCount * ms('1s');
      },
    };

    this.#tradingClient = axios.create({
      baseURL: options.usePaperTrading ? 'https://paper-api.alpaca.markets' : 'https://api.alpaca.markets',
      headers,
    });
    axiosRetry(this.#tradingClient, retryConfig);
    simplifyError(this.#tradingClient);

    /*
     * Paper and live accounts read market data from the same host. The sandbox data host is for
     * Broker API partners and rejects Trading API keys with a 401.
     * @see https://docs.alpaca.markets/us/docs/historical-api
     */
    this.#marketDataClient = axios.create({
      baseURL: 'https://data.alpaca.markets',
      headers,
    });
    axiosRetry(this.#marketDataClient, retryConfig);
    simplifyError(this.#marketDataClient);
  }

  /** @see https://docs.alpaca.markets/reference/get-v2-clock */
  async getClock() {
    const response = await this.#tradingClient.get('/v2/clock');
    return ClockSchema.parse(response.data);
  }

  /** @see https://docs.alpaca.markets/reference/stocklatestbars */
  async getStockBarsLatest(params: {feed?: string | undefined; symbols: string}) {
    const response = await this.#marketDataClient.get('/v2/stocks/bars/latest', {params});
    return LatestBarsResponseSchema.parse(response.data);
  }

  /** @see https://docs.alpaca.markets/reference/cryptolatestbars */
  async getCryptoBarsLatest(params: {symbols: string}) {
    const response = await this.#marketDataClient.get('/v1beta3/crypto/us/latest/bars', {params});
    return LatestBarsResponseSchema.parse(response.data);
  }

  /** @see https://docs.alpaca.markets/reference/stockbars */
  async getStockBars(params: {
    /**
     * `raw`, `split`, `dividend`, `spin-off`, `all`, or a comma-separated mix. Alpaca adjusts
     * nothing when omitted, so comparing prices across time wants
     * {@link AlpacaAPI.CONTINUOUS_PRICE_ADJUSTMENT}, while reconciling a fill wants `raw`.
     */
    adjustment?: string | undefined;
    end: string;
    feed?: string | undefined;
    limit: number;
    page_token?: string | undefined;
    start: string;
    symbols: string;
    timeframe: string;
  }) {
    const response = await this.#marketDataClient.get('/v2/stocks/bars', {params});
    return BarsResponseSchema.parse(response.data);
  }

  /** @see https://docs.alpaca.markets/reference/stocksnapshots-1 */
  async getStockSnapshots(params: {feed?: string | undefined; symbols: string}) {
    const response = await this.#marketDataClient.get('/v2/stocks/snapshots', {params});
    return SnapshotsResponseSchema.parse(response.data);
  }

  /**
   * A caller that cannot wait passes `signal`: the retry policy this client is built with would
   * otherwise keep a failing request alive for minutes. An aborted request is not retried again,
   * since `axios-retry` excludes `ERR_CANCELED`.
   *
   * @see https://docs.alpaca.markets/reference/news-3
   */
  async getNews(
    params: {
      end?: string | undefined;
      exclude_contentless?: boolean | undefined;
      include_content?: boolean | undefined;
      limit?: number | undefined;
      page_token?: string | undefined;
      sort?: 'asc' | 'desc' | undefined;
      start?: string | undefined;
      symbols?: string | undefined;
    },
    signal?: AbortSignal
  ) {
    const response = await this.#marketDataClient.get('/v1beta1/news', {params, ...(signal ? {signal} : {})});
    return NewsResponseSchema.parse(response.data);
  }

  /** @see https://docs.alpaca.markets/reference/cryptobars-1 */
  async getCryptoBars(params: {
    end: string;
    limit: number;
    page_token?: string | undefined;
    start: string;
    symbols: string;
    timeframe: string;
  }) {
    const response = await this.#marketDataClient.get('/v1beta3/crypto/us/bars', {params});
    return BarsResponseSchema.parse(response.data);
  }

  /** @see https://docs.alpaca.markets/reference/getaccount-1 */
  async getAccount() {
    const response = await this.#tradingClient.get('/v2/account');
    return AccountSchema.parse(response.data);
  }

  /** @see https://docs.alpaca.markets/reference/getallopenpositions */
  async getPositions() {
    const response = await this.#tradingClient.get('/v2/positions');
    return z.array(PositionSchema).parse(response.data);
  }

  /** @see https://docs.alpaca.markets/reference/getallorders */
  async getOrders(params: {status: string; symbols?: string}) {
    const response = await this.#tradingClient.get('/v2/orders', {params});
    return z.array(OrderSchema).parse(response.data);
  }

  /**
   * The cash-relevant fields of every open order, whatever its kind. Read with a schema of its own so
   * an order this integration never trades (an event contract, an IPO subscription) cannot fail it.
   * ponytail: one page of up to 500 orders, follow Alpaca's cursor if an account ever holds more.
   *
   * @see https://docs.alpaca.markets/reference/getallorders
   */
  async getOpenOrderCommitments() {
    const response = await this.#tradingClient.get('/v2/orders', {params: {limit: 500, status: 'open'}});
    return z.array(OrderCommitmentSchema).parse(response.data);
  }

  /**
   * The order placed under a client order id, open or finished, or `undefined` when Alpaca has none
   * under it yet.
   *
   * @see https://docs.alpaca.markets/us/reference/getorderbyclientorderid
   */
  async getOrderByClientOrderId(clientOrderId: string) {
    try {
      const response = await this.#tradingClient.get('/v2/orders:by_client_order_id', {
        params: {client_order_id: clientOrderId},
      });
      return OrderSchema.parse(response.data);
    } catch (error) {
      if (error instanceof SimplifiedHttpError && error.status === 404) {
        return undefined;
      }
      throw error;
    }
  }

  /** @see https://docs.alpaca.markets/reference/deleteorderbyorderid */
  async deleteOrder(orderId: string) {
    await this.#tradingClient.delete(`/v2/orders/${orderId}`);
  }

  /**
   * Replaces a resting order in place: each field given overrides the existing order's, the rest
   * carry over, and the venue answers with a new order id. The replacement is atomic, so unlike a
   * cancel followed by a placement it leaves no window in which a position is unprotected.
   *
   * Not retried. A replace that times out may still have been applied, and a second attempt would
   * then be read against an order id the first one already retired.
   *
   * @see https://docs.alpaca.markets/reference/patchorderbyorderid
   */
  async patchOrder(
    orderId: string,
    params: {
      limit_price?: string | undefined;
      qty?: string | undefined;
      stop_price?: string | undefined;
      time_in_force?: string | undefined;
    }
  ) {
    return readOrderResponse(this.#tradingClient.patch(`/v2/orders/${orderId}`, params), OrderSchema, {
      operation: `Alpaca replacement of order ${orderId}`,
    });
  }

  /**
   * @see https://docs.alpaca.markets/reference/postorder
   * @see https://docs.alpaca.markets/us/docs/working-with-orders#using-client-order-ids
   */
  async postOrder(params: {
    client_order_id: string;
    extended_hours?: boolean | undefined;
    limit_price?: string | undefined;
    notional?: string | undefined;
    qty?: string | undefined;
    side: string;
    /** Trigger price of a `stop` or `stop_limit` order, which the venue requires for those types. */
    stop_price?: string | undefined;
    symbol: string;
    time_in_force: string;
    type: string;
  }) {
    return readOrderResponse(this.#tradingClient.post('/v2/orders', params), OrderSchema, {
      clientOrderId: params.client_order_id,
      operation: `Alpaca order for ${params.symbol}`,
    });
  }

  /** @see https://docs.alpaca.markets/reference/get-v2-assets */
  async getAssets(params: {asset_class: AlpacaAssetClass}) {
    const response = await this.#tradingClient.get('/v2/assets', {params});
    return z.array(AssetSchema).parse(response.data);
  }
}
