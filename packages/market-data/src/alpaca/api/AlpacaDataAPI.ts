import axios from 'axios';
import axiosRetry from 'axios-retry';
import {ms} from 'ms';
import {simplifyError} from '../../http/simplifyError.js';
import {BarsResponseSchema, LatestBarsResponseSchema} from './schema/BarSchema.js';
import {NewsResponseSchema} from './schema/NewsSchema.js';
import {SnapshotsResponseSchema} from './schema/SnapshotSchema.js';

export interface AlpacaDataAPIOptions {
  apiKey: string;
  apiSecret: string;
}

export class AlpacaDataAPI {
  /**
   * Unadjusted, a 2:1 split reads as a 50% crash to every indicator. Dividends are left out on
   * purpose: each new payout rewrites past prices, so a cached series drifts and a backtest stops
   * being reproducible.
   */
  static readonly CONTINUOUS_PRICE_ADJUSTMENT = 'split,spin-off';

  readonly #dataClient;

  constructor(options: AlpacaDataAPIOptions) {
    /*
     * Paper and live accounts read market data from the same host. The sandbox data host is for
     * Broker API partners and rejects Trading API keys with a 401.
     * @see https://docs.alpaca.markets/us/docs/historical-api
     */
    this.#dataClient = axios.create({
      baseURL: 'https://data.alpaca.markets',
      headers: {
        'APCA-API-KEY-ID': options.apiKey,
        'APCA-API-SECRET-KEY': options.apiSecret,
      },
    });
    axiosRetry(this.#dataClient, {
      retries: 20,
      retryCondition: axiosRetry.isIdempotentRequestError,
      retryDelay: retryCount => retryCount * ms('1s'),
    });
    simplifyError(this.#dataClient);
  }

  /** @see https://docs.alpaca.markets/reference/stocklatestbars */
  async getStockBarsLatest(params: {feed?: string | undefined; symbols: string}) {
    const response = await this.#dataClient.get('/v2/stocks/bars/latest', {params});
    return LatestBarsResponseSchema.parse(response.data);
  }

  /** @see https://docs.alpaca.markets/reference/cryptolatestbars */
  async getCryptoBarsLatest(params: {symbols: string}) {
    const response = await this.#dataClient.get('/v1beta3/crypto/us/latest/bars', {params});
    return LatestBarsResponseSchema.parse(response.data);
  }

  /** @see https://docs.alpaca.markets/reference/stockbars */
  async getStockBars(params: {
    /**
     * `raw`, `split`, `dividend`, `spin-off`, `all`, or a comma-separated mix. Alpaca adjusts
     * nothing when omitted, so comparing prices across time wants
     * {@link AlpacaDataAPI.CONTINUOUS_PRICE_ADJUSTMENT}, while reconciling a fill wants `raw`.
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
    const response = await this.#dataClient.get('/v2/stocks/bars', {params});
    return BarsResponseSchema.parse(response.data);
  }

  /** @see https://docs.alpaca.markets/reference/stocksnapshots-1 */
  async getStockSnapshots(params: {feed?: string | undefined; symbols: string}) {
    const response = await this.#dataClient.get('/v2/stocks/snapshots', {params});
    return SnapshotsResponseSchema.parse(response.data);
  }

  /** @see https://docs.alpaca.markets/reference/news-3 */
  async getNews(params: {
    exclude_contentless?: boolean | undefined;
    limit?: number | undefined;
    sort?: 'asc' | 'desc' | undefined;
    start?: string | undefined;
    symbols?: string | undefined;
  }) {
    const response = await this.#dataClient.get('/v1beta1/news', {params});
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
    const response = await this.#dataClient.get('/v1beta3/crypto/us/bars', {params});
    return BarsResponseSchema.parse(response.data);
  }
}
