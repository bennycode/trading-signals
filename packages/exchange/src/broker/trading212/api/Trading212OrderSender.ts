import type {AxiosInstance} from 'axios';
import {readOrderResponse} from '../../AmbiguousOrderError.js';
import {nextQuantityPrecision, truncateToPrecision} from './quantityPrecision.js';
import {
  OrderSchema,
  type PlaceLimitOrderRequest,
  type PlaceMarketOrderRequest,
  type PlaceStopLimitOrderRequest,
  type PlaceStopOrderRequest,
} from './schema/OrderSchema.js';

/** Trading212 throttles order placement to one request every two seconds, 429 beyond it. */
const ORDER_THROTTLE_MS = 2_000;

/** Sends orders within the throttle, with as many decimals as the instrument allows. */
export class Trading212OrderSender {
  readonly #httpClient: AxiosInstance;
  /** When each order endpoint last refused an order: a refusal uses up the throttle like a placement does. */
  readonly #refusedAt = new Map<string, number>();

  constructor(httpClient: AxiosInstance) {
    this.#httpClient = httpClient;
  }

  /** Trading212 has no client order id to deduplicate a second POST. */
  async post(
    url: string,
    order: PlaceMarketOrderRequest | PlaceLimitOrderRequest | PlaceStopOrderRequest | PlaceStopLimitOrderRequest
  ) {
    const context = {operation: `Trading212 order for ${order.ticker}`};
    let attempt = order;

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
}
