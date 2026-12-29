import Big from 'big.js';
import type {Trading212API} from './api/Trading212API.js';
import {Trading212BrokerMapper} from './Trading212BrokerMapper.js';

/**
 * Trading212's documented rate for currency-conversion fees on cross-currency trades
 * (~0.15% per leg). The actual amount on each fill comes back via
 * `fill.walletImpact.taxes[].quantity` and may vary slightly with the FX rate of the day.
 *
 * @see https://helpcentre.trading212.com/hc/en-us/articles/360008842317
 */
export const CURRENCY_CONVERSION_FEE_RATE = new Big(0.0015);

/** How many pages of order history are searched for a fill that tells an exchange rate. */
export const FX_HISTORY_PAGES = 5;

/** How long an exchange rate is reused, since the endpoints it comes from allow few requests. */
export const FX_RATE_TTL_MS = 60_000;

/** How long a balance read waits for an exchange rate before it reports no cash to buy with. */
export const FX_RATE_WAIT_MS = 10_000;

/** How old a fill may be for its exchange rate to still count as today's. */
export const FX_FILL_MAX_AGE_MS = 7 * 24 * 60 * 60_000;

/** Exchange rates out of the account's currency, which Trading212 has no endpoint for. */
export class Trading212Rates {
  readonly #api: Pick<Trading212API, 'getEquityPositions' | 'getHistoryOrdersPage'>;
  /** Exchange rates by currency: shared while being looked up, then kept for a minute. */
  readonly #rates = new Map<string, {at?: number; rate: Promise<Big>}>();

  constructor(api: Pick<Trading212API, 'getEquityPositions' | 'getHistoryOrdersPage'>) {
    this.#api = api;
  }

  /**
   * What the account's cash can spend in the currency. A rate that is missing or slow leaves buys
   * without cash, never sells without their shares.
   */
  async spendable(cash: Big, currency: string, accountCurrency: string): Promise<Big> {
    if (currency === accountCurrency || cash.eq(0)) {
      return cash;
    }
    const rate = await this.#to(currency, accountCurrency).catch((error: unknown) => {
      console.warn(error instanceof Error ? error.message : error);
      return new Big(0);
    });
    return cash.times(rate).div(CURRENCY_CONVERSION_FEE_RATE.plus(1));
  }

  /**
   * The rate into the currency, shared while it is looked up and then kept for a minute, found or not:
   * a lookup that finds nothing reads several pages of history, whose quota the fill watcher needs.
   */
  #to(currency: string, accountCurrency: string): Promise<Big> {
    const known = this.#rates.get(currency);
    if (known && (known.at === undefined || Date.now() - known.at < FX_RATE_TTL_MS)) {
      return known.rate;
    }
    let timer: NodeJS.Timeout | undefined;
    const slow = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`Trading212 took too long to tell the rate into ${currency}.`)),
        FX_RATE_WAIT_MS
      );
    });
    const entry: {at?: number; rate: Promise<Big>} = {
      rate: Promise.race([this.#lookUp(currency, accountCurrency), slow]).finally(() => clearTimeout(timer)),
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
  async #lookUp(currency: string, accountCurrency: string): Promise<Big> {
    const positions = await this.#api.getEquityPositions();
    const held = positions.find(
      position => position.instrument.currency === currency && position.walletImpact.currentValue > 0
    );
    if (held) {
      return new Big(held.quantity).times(held.currentPrice).div(held.walletImpact.currentValue);
    }
    let nextPath: string | undefined;
    // ponytail: a few pages of history at most, since the endpoint allows 20 requests a minute.
    for (let page = 0; page < FX_HISTORY_PAGES; page++) {
      const {items, nextPagePath} = await this.#api.getHistoryOrdersPage({nextPath});
      for (const {fill, order} of items) {
        const recent = Date.now() - new Date(fill?.filledAt ?? 0).getTime() < FX_FILL_MAX_AGE_MS;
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
}
