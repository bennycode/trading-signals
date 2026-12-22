import {describe, expect, it, onTestFinished, vi} from 'vitest';
import {OrderPosition, OrderSide, OrderType, TradingPair, type NewsSource} from '@typedtrader/exchange';
import type {PlatformDispatcher} from '../service/PlatformDispatcher.js';
import type {TradeEvent} from './Notifier.js';
import {StopNewsNotifier} from './StopNewsNotifier.js';

const event: TradeEvent = {
  accountId: 3,
  accountName: 'live',
  fill: {
    created_at: '2026-09-01T15:00:00.000Z',
    fee: '0',
    feeAsset: 'USD',
    order_id: '7',
    orderType: OrderType.STOP,
    pair: new TradingPair('NET', 'USD'),
    position: OrderPosition.LONG,
    price: '338.10',
    side: OrderSide.SELL,
    size: '37.29',
  },
  kind: 'stopFilled',
  userId: 'telegram:42',
};

async function messagesFor(source: NewsSource | undefined) {
  const sendToAccount = vi.fn<PlatformDispatcher['sendToAccount']>();
  await new StopNewsNotifier({sendToAccount}, () => source).notify(event);
  return sendToAccount.mock.calls;
}

describe('StopNewsNotifier', () => {
  it('sends the news of the last three days, however long ago the stop was placed', async () => {
    vi.useFakeTimers({now: new Date('2026-10-30T15:00:00.000Z'), toFake: ['Date']});
    onTestFinished(() => void vi.useRealTimers());
    const article = {headline: 'Partner Award', publishedAtInISO: '2026-10-30T14:00:00Z', source: 'benzinga'};
    const getNews = vi
      .fn<NewsSource['getNews']>()
      .mockResolvedValue([{...article, url: 'https://example.com/1'}, article]);

    expect(await messagesFor({getNews})).toEqual([
      [
        3,
        [
          '📰 News on NET in the last 3 days:',
          '- Partner Award (benzinga) https://example.com/1',
          '- Partner Award (benzinga)',
        ].join('\n'),
      ],
    ]);
    expect(getNews).toHaveBeenCalledWith(event.fill.pair, {limit: 5, startTimeInISO: '2026-10-27T15:00:00.000Z'});
  });

  it('keeps a stock without news apart from one the source does not cover', async () => {
    expect(await messagesFor({getNews: async () => []})).toEqual([[3, '📰 No news on NET in the last 3 days.']]);
    expect(await messagesFor({getNews: async () => undefined})).toEqual([
      [3, '📰 The news source does not cover NET.'],
    ]);
  });

  it('sends nothing for an account without a news source', async () => {
    expect(await messagesFor(undefined)).toEqual([]);
  });
});
