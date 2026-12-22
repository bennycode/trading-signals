import type {NewsSource} from '@typedtrader/exchange';
import type {PlatformDispatcher} from '../service/PlatformDispatcher.js';
import type {Notifier, TradeEvent} from './Notifier.js';

const LOOKBACK_DAYS = 3;

/**
 * Follows a stop fill up with the recent news on what was sold, as background and not as the reason it
 * sold. A message of its own, so that a slow news source cannot hold back the alert.
 */
export class StopNewsNotifier implements Notifier {
  readonly #dispatcher: Pick<PlatformDispatcher, 'sendToAccount'>;
  readonly #newsSourceOf: (userId: string, accountId: number) => NewsSource | undefined;

  constructor(
    dispatcher: Pick<PlatformDispatcher, 'sendToAccount'>,
    newsSourceOf: (userId: string, accountId: number) => NewsSource | undefined
  ) {
    this.#dispatcher = dispatcher;
    this.#newsSourceOf = newsSourceOf;
  }

  async notify({accountId, fill: {pair}, userId}: TradeEvent): Promise<void> {
    const source = this.#newsSourceOf(userId, accountId);
    if (!source) {
      return;
    }
    // Counted from now, since Alpaca dates a fill by when its stop was placed, which can be weeks ago.
    const start = new Date();
    start.setUTCDate(start.getUTCDate() - LOOKBACK_DAYS);
    const news = await source.getNews(pair, {limit: 5, startTimeInISO: start.toISOString()});

    let text = `📰 News on ${pair.base} in the last ${LOOKBACK_DAYS} days:`;
    if (news === undefined) {
      text = `📰 The news source does not cover ${pair.base}.`;
    } else if (news.length === 0) {
      text = `📰 No news on ${pair.base} in the last ${LOOKBACK_DAYS} days.`;
    }
    const headlines = news?.map(({headline, source: publisher, url}) =>
      [`- ${headline} (${publisher})`, url].filter(Boolean).join(' ')
    );
    await this.#dispatcher.sendToAccount(accountId, [text, ...(headlines ?? [])].join('\n'));
  }
}
