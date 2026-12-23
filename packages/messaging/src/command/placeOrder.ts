import {submitOrder, type OrderSide, type TradingPair} from '@typedtrader/exchange';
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

    const {limitPrice, pair, quantity, side} = params;
    const order = await submitOrder(getAccountBrokerClient(account), pair, {limit: limitPrice, side, size: quantity});
    const price = limitPrice === undefined ? '' : ` @ ${limitPrice} ${pair.counter}`;

    // The venue's own size, which a broker that caps the decimals of a quantity may have reduced.
    return `Placed ${order.type} ${side} (${order.id}) for ${order.size} ${pair.base}${price} on "${account.name}"`;
  } catch (error) {
    if (error instanceof Error) {
      return `Error placing order: ${error.message}`;
    }
    return 'Error placing order';
  }
};
