import Big from 'big.js';
import {OrderPosition, type Balance} from '../Broker.js';
import type {Account} from './api/schema/AccountSchema.js';
import {AlpacaAssetClass, AlpacaOrderSide, type OrderCommitment} from './api/schema/OrderSchema.js';

/**
 * Cash that open buy orders have spoken for. Alpaca leaves `cash` untouched while a buy rests,
 * and the buying-power fields that do move are scaled by the account's margin multiplier, so the
 * part still free to spend is worked out from the orders themselves: what remains unfilled, at the
 * price each one names. A market order for a quantity names no price until it fills, so it is not
 * counted; one for an amount of cash is.
 */
function cashCommitted(orders: readonly OrderCommitment[]): Big {
  return orders
    .filter(order => order.side === AlpacaOrderSide.BUY)
    .reduce((sum, order) => {
      const unfilled = new Big(order.qty ?? 0).minus(order.filled_qty);
      // What has filled already left the cash; only the rest is still spoken for.
      const spent = new Big(order.filled_qty).mul(order.filled_avg_price ?? 0);
      if (order.notional !== null) {
        return sum.plus(new Big(order.notional).minus(spent));
      }
      const price = order.limit_price ?? order.stop_price;
      if (price === null) {
        return sum;
      }
      // An option is quoted per share and sized in contracts of 100 shares.
      const multiplier = order.asset_class === AlpacaAssetClass.US_OPTION ? 100 : 1;
      return sum.plus(unfilled.mul(price).mul(multiplier));
    }, new Big(0));
}

export function alpacaCashBalance(account: Account, openOrders: readonly OrderCommitment[]): Balance {
  const cash = new Big(account.cash);
  const committed = cashCommitted(openOrders);
  // A margin debit leaves cash below zero, which nothing can be held from.
  const held = committed.gt(cash) ? (cash.gt(0) ? cash : new Big(0)) : committed;

  return {
    available: cash.minus(held).gt(0) ? cash.minus(held).toFixed() : '0',
    currency: account.currency,
    hold: held.toFixed(),
    position: OrderPosition.LONG,
  };
}
