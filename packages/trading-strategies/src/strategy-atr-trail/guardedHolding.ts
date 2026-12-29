import Big from 'big.js';
import type {TradingPair} from '@typedtrader/exchange';
import {OrderPosition, OrderType} from '@typedtrader/exchange';
import type {AccountSnapshot} from '../account/AccountSnapshot.js';

/**
 * Left alone until it is not: an order other than a stop works on it, a second stop rests beside the
 * strategy's one (placed by hand, it holds shares a raised stop would need), or it could not be read.
 */
export function busy(snapshot: AccountSnapshot, pair: TradingPair): boolean {
  const instrument = pair.asString('/');
  const open = snapshot.openOrders.get(instrument) ?? [];
  return snapshot.unread.has(instrument) || open.length > 1 || open.some(order => order.type !== OrderType.STOP);
}

/** The trigger of the one stop {@link busy} lets rest on an instrument. */
export function restingStop(snapshot: AccountSnapshot, pair: TradingPair): string | undefined {
  const [order] = snapshot.openOrders.get(pair.asString('/')) ?? [];
  return order && 'stopPrice' in order ? order.stopPrice : undefined;
}

export function heldOf(snapshot: AccountSnapshot, pair: TradingPair): Big {
  const balance = snapshot.balances.find(entry => entry.currency === pair.base);
  return balance?.position === OrderPosition.LONG ? new Big(balance.available).plus(balance.hold) : new Big(0);
}

export function highestStop(stops: readonly (string | undefined)[]): Big | undefined {
  return stops
    .flatMap(price => (price === undefined ? [] : [new Big(price)]))
    .reduce<Big | undefined>((highest, price) => (highest?.gte(price) ? highest : price), undefined);
}
