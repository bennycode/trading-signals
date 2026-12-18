import type {TradingPair} from '@typedtrader/exchange';
import {OrderSide} from '@typedtrader/exchange';
import {getAccountBrokerClient} from '../broker/getAccountBrokerClient.js';
import {getAccountOrError} from '../validation/getAccountOrError.js';

export interface PlaceOrderParams {
  userId: string;
  accountId: number;
  pair: TradingPair;
  side: OrderSide;
  /** Quantity in base asset (e.g. "100" for 100 shares). */
  quantity: string;
  /** Limit price in counter asset. Omit for market orders. */
  limitPrice?: string | undefined;
}

/**
 * Places a market or limit order on the user's exchange account and returns a
 * human-readable reply. Any error (unknown account, exchange rejection, etc.)
 * is caught and folded into the returned string — the caller never sees an
 * exception.
 */
export const placeOrder = async (params: PlaceOrderParams) => {
  try {
    const account = getAccountOrError(params.userId, params.accountId);

    const client = getAccountBrokerClient(account);

    const sideLabel = params.side === OrderSide.BUY ? 'BUY' : 'SELL';

    if (params.limitPrice === undefined) {
      const order = await client.placeMarketOrder(params.pair, {
        side: params.side,
        size: params.quantity,
        sizeInCounter: false,
      });

      // The venue's own size, which a broker that caps the decimals of a quantity may have reduced.
      return `Placed MARKET ${sideLabel} (${order.id}) for ${order.size} ${params.pair.base} on "${account.name}"`;
    }

    const order = await client.placeLimitOrder(params.pair, {
      price: params.limitPrice,
      side: params.side,
      size: params.quantity,
    });

    return `Placed LIMIT ${sideLabel} (${order.id}) for ${order.size} ${params.pair.base} @ ${params.limitPrice} ${params.pair.counter} on "${account.name}"`;
  } catch (error) {
    if (error instanceof Error) {
      return `Error placing order: ${error.message}`;
    }
    return 'Error placing order';
  }
};
