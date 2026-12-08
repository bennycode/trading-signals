import Big from 'big.js';
import type {StopNews, StopNewsHeadline, TradeEvent} from './Notifier.js';

const signed = (value: Big, places: number) =>
  `${value.lt(0) ? '−' : '+'}${value.abs().toFixed(places, Big.roundHalfUp)}`;

const dayLabel = (days: number) => `${days} ${days === 1 ? 'day' : 'days'}`;

function formatHeadline(article: StopNewsHeadline): string {
  const source = article.source ? ` (${article.source})` : '';
  const url = article.url ? ` ${article.url}` : '';
  return `- ${article.headline}${source}${url}`;
}

function describeStopNews(news: StopNews): string {
  switch (news.kind) {
    case 'found': {
      const lines = news.articles.map(formatHeadline);
      return `Recent news (last ${dayLabel(news.lookbackDays)}):\n${lines.join('\n')}`;
    }
    case 'empty':
      return `No news found in the last ${dayLabel(news.lookbackDays)}.`;
    case 'unsupportedVenue':
      return 'News coverage is unavailable for non-US listings.';
    case 'unavailable':
      return 'News lookup unavailable.';
  }
}

/**
 * Formats a {@link TradeEvent}, naming the account, since a paper and a live one may hold the same:
 * "🛑 Stop filled on live: NET, 37.29 sh at 338.10 USD. Realised −412.30 EUR (−8.1%)."
 * When news context was checked, appends the headlines or the explicit reason none were shown.
 */
export function describeTradeEvent({accountName, fill, news}: TradeEvent): string {
  const size = new Big(fill.size).round(4, Big.roundDown).toFixed();
  const sold = `🛑 Stop filled on ${accountName}: ${fill.pair.base}, ${size} sh at ${new Big(fill.price).toFixed(2)} ${fill.pair.counter}.`;
  const realised = fill.realised;
  let summary = sold;
  if (realised) {
    const amount = new Big(realised.amount);
    const cost = realised.costBasis === undefined ? undefined : new Big(realised.costBasis);
    const percent = cost?.gt(0) ? ` (${signed(amount.div(cost).times(100), 1)}%)` : '';
    summary = `${sold} Realised ${signed(amount, 2)} ${realised.currency}${percent}.`;
  }
  return news ? `${summary}\n\n${describeStopNews(news)}` : summary;
}
