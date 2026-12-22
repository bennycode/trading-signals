import {setTimeout} from 'node:timers/promises';
import {describe, expect, it, onTestFinished, vi} from 'vitest';
import {OrderPosition, OrderSide, OrderType, TradingPair, type NewsSource} from '@typedtrader/exchange';
import type {logger} from '../logger.js';
import type {Notifier, TradeEvent} from './Notifier.js';
import {withStopNews} from './stopNews.js';

vi.mock(import('../logger.js'), () => ({
  logger: {debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn()} as unknown as typeof logger,
}));

/** Never fires unless a test lets it. */
vi.mock(import('node:timers/promises'), async importActual => ({
  ...(await importActual()),
  setTimeout: vi.fn(() => new Promise<never>(() => {})),
}));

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

const setup = (getNews: NewsSource['getNews']) => {
  const notify = vi.fn<Notifier['notify']>().mockResolvedValue();
  return {notifier: withStopNews({notify}, () => ({getNews})), notify};
};

describe('withStopNews', () => {
  it('tells of the stop with the news of the last three days, however long ago it was placed', async () => {
    vi.useFakeTimers({now: new Date('2026-10-30T15:00:00.000Z'), toFake: ['Date']});
    onTestFinished(() => void vi.useRealTimers());
    const news = [{headline: 'Partner Award', publishedAtInISO: '2026-10-30T14:00:00Z', source: 'benzinga'}];
    const getNews = vi.fn<NewsSource['getNews']>().mockResolvedValue(news);
    const {notifier, notify} = setup(getNews);

    await notifier.notify(event);

    expect(getNews).toHaveBeenCalledWith(event.fill.pair, {limit: 5, startTimeInISO: '2026-10-27T15:00:00.000Z'});
    expect(notify).toHaveBeenCalledExactlyOnceWith({...event, news});
  });

  it('keeps a listing the source does not cover apart from one without news', async () => {
    const {notifier, notify} = setup(async () => undefined);
    await notifier.notify(event);
    expect(notify).toHaveBeenCalledExactlyOnceWith({...event, news: 'notCovered'});
  });

  it('still tells of the stop when the lookup fails or the account has no source', async () => {
    const {notifier, notify} = setup(async () => Promise.reject(new Error('down')));
    await notifier.notify(event);
    await withStopNews({notify}, () => undefined).notify(event);
    expect(notify.mock.calls).toEqual([[{...event, news: 'unavailable'}], [{...event, news: 'unavailable'}]]);
  });

  it('does not wait longer than five seconds for a source that hangs', async () => {
    vi.mocked(setTimeout).mockResolvedValueOnce(undefined);
    const {notifier, notify} = setup(async () => new Promise(() => {}));

    await notifier.notify(event);

    expect(setTimeout).toHaveBeenCalledWith(5_000, undefined, {ref: false});
    expect(notify).toHaveBeenCalledExactlyOnceWith({...event, news: 'unavailable'});
  });
});
