import Big from 'big.js';
import type {TradeEvent} from './Notifier.js';
import {STOP_NEWS_LOOKBACK_DAYS, type StopNews} from './stopNews.js';

const signed = (value: Big, places: number) =>
  `${value.lt(0) ? '−' : '+'}${value.abs().toFixed(places, Big.roundHalfUp)}`;

function describeNews(news: StopNews): string {
  if (news === 'unsupportedVenue') {
    return 'News coverage is unavailable for non-US listings.';
  }
  if (news === 'unavailable') {
    return 'News lookup unavailable.';
  }
  if (news.length === 0) {
    return `No news found in the last ${STOP_NEWS_LOOKBACK_DAYS} days.`;
  }
  const headlines = news.map(({headline, source, url}) => `- ${headline} (${source})${url ? ` ${url}` : ''}`);
  return [`Recent news (last ${STOP_NEWS_LOOKBACK_DAYS} days):`, ...headlines].join('\n');
}

/**
 * One line for a {@link TradeEvent}, naming the account, since a paper and a live one may hold the same:
 * "🛑 Stop filled on live: NET, 37.29 sh at 338.10 USD. Realised −412.30 EUR (−8.1%)."
 */
function describeFill({accountName, fill}: TradeEvent): string {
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

export function describeTradeEvent(event: TradeEvent): string {
  return event.news === undefined ? describeFill(event) : `${describeFill(event)}\n\n${describeNews(event.news)}`;
}
