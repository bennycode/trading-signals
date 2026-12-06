import Big from 'big.js';
import type {TradeEvent} from './Notifier.js';

const signed = (value: Big, places: number) =>
  `${value.lt(0) ? '−' : '+'}${value.abs().toFixed(places, Big.roundHalfUp)}`;

/**
 * One line for a {@link TradeEvent}, naming the account, since a paper and a live one may hold the same:
 * "🛑 Stop filled on live: NET, 37.29 sh at 338.10 USD. Realised −412.30 EUR (−8.1%)."
 */
export function describeTradeEvent({accountName, fill}: TradeEvent): string {
  const size = new Big(fill.size).round(4, Big.roundDown).toFixed();
  const sold = `🛑 Stop filled on ${accountName}: ${fill.pair.base}, ${size} sh at ${new Big(fill.price).toFixed(2)} ${fill.pair.counter}.`;
  const realised = fill.realised;
  if (!realised) {
    return sold;
  }
  const amount = new Big(realised.amount);
  const cost = realised.costBasis === undefined ? undefined : new Big(realised.costBasis);
  const percent = cost?.gt(0) ? ` (${signed(amount.div(cost).times(100), 1)}%)` : '';
  return `${sold} Realised ${signed(amount, 2)} ${realised.currency}${percent}.`;
}
