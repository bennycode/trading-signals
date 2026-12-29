import {expect, it, vi} from 'vitest';
import type {Candle} from './Broker.js';
import {MarketDataSource} from './MarketDataSource.js';
import {TradingPair} from './TradingPair.js';
import {Trading212Broker} from './trading212/Trading212Broker.js';
import {Trading212API} from './trading212/api/Trading212API.js';
import {IbkrBroker} from './ibkr/IbkrBroker.js';

class SlowFeed extends MarketDataSource {
  readonly opened = Promise.withResolvers<string>();
  override unwatchCandles = vi.fn();
  override disconnect = vi.fn();

  override async getCandles(): Promise<Candle[]> {
    return [];
  }

  protected override async getNewestCandles(): Promise<Candle[]> {
    return [];
  }

  override watchCandles(): Promise<string> {
    return this.opened.promise;
  }
}

const pair = new TradingPair('SHOP', 'USD');

it.each([
  ['Interactive Brokers', (marketData: SlowFeed) => new IbkrBroker({marketData})],
  [
    'Trading212',
    (marketData: SlowFeed) => {
      vi.spyOn(Trading212API.prototype, 'getInstruments').mockResolvedValue([]);
      return new Trading212Broker({apiKey: 'key', apiSecret: 'secret', marketData, usePaperTrading: true});
    },
  ],
])('leaves a candle feed that opens after %s disconnected', async (_name, create) => {
  const feed = new SlowFeed();
  const broker = create(feed);

  const watching = broker.watchCandles(pair, 60_000, new Date(0).toISOString());
  broker.disconnect();
  feed.opened.resolve('topic');

  await expect(watching).rejects.toThrow();
  expect(feed.unwatchCandles, 'the feed must not keep streaming to nobody').toHaveBeenCalledWith('topic');
  expect(feed.disconnect, 'the feed belongs to whoever created it').not.toHaveBeenCalled();
});

it('passes candles on under the name the data source knows, until they are unwatched', async () => {
  vi.spyOn(Trading212API.prototype, 'getInstruments').mockResolvedValue([]);
  const feed = new SlowFeed();
  feed.opened.resolve('topic');
  const getLatestCandle = vi.spyOn(feed, 'getLatestCandle').mockRejectedValue(new Error('no candle'));
  const broker = new Trading212Broker({apiKey: 'key', apiSecret: 'secret', marketData: feed, usePaperTrading: true});

  await expect(broker.getLatestCandle(new TradingPair('SHOP_US_EQ', 'USD'), 60_000)).rejects.toThrow('no candle');
  expect(getLatestCandle).toHaveBeenCalledWith(pair, 60_000);

  const received = vi.fn();
  broker.on(await broker.watchCandles(pair, 60_000, new Date(0).toISOString()), received);
  feed.emit('topic', 'candle');
  expect(received).toHaveBeenCalledExactlyOnceWith('candle');

  broker.unwatchCandles('topic');
  expect(feed.listenerCount('topic'), 'a shared feed must not keep listeners of brokers that left').toBe(0);
});
