import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {FakeAlpacaSocket as FakeSocket} from '../../fixtures/FakeAlpacaSocket.js';
import {getAlpacaClient} from './getAlpacaClient.js';
import {getAlpacaMarketData} from './getAlpacaMarketData.js';
import {TradingPair} from '../TradingPair.js';
import {SimplifiedHttpError} from '../../util/SimplifiedHttpError.js';
import type {AlpacaAPI} from './api/AlpacaAPI.js';

const mockMethods = {
  // An empty response means "not a crypto symbol", so the pairs below are treated as stocks.
  getCryptoBarsLatest: vi.fn<AlpacaAPI['getCryptoBarsLatest']>().mockResolvedValue({bars: {}}),
  getStockBars: vi.fn<AlpacaAPI['getStockBars']>().mockResolvedValue({bars: {}, next_page_token: null}),
  getStockBarsLatest: vi.fn<AlpacaAPI['getStockBarsLatest']>(),
};

vi.mock(import('./api/AlpacaAPI.js'), () => ({
  AlpacaAPI: class {
    // The mock replaces the real class, so the static the candle request reads has to come along.
    static CONTINUOUS_PRICE_ADJUSTMENT = 'split,spin-off' as const;
    getCryptoBarsLatest = mockMethods.getCryptoBarsLatest;
    getStockBars = mockMethods.getStockBars;
    getStockBarsLatest = mockMethods.getStockBarsLatest;
  } as unknown as typeof AlpacaAPI,
}));

const {AlpacaMarketData} = await import('./AlpacaMarketData.js');

const credentials = {apiKey: 'key', apiSecret: 'secret', usePaperTrading: false};
const pair = new TradingPair('AAPL', 'USD');

describe('AlpacaMarketData', () => {
  // Sequential: the tests share one mocked API, so a queued probe result must not land in the other test.
  describe('getCandles', {concurrent: false}, () => {
    const fetchFeed = async () => {
      await new AlpacaMarketData(credentials).getCandles(pair, {
        intervalInMillis: 86_400_000,
        startTimeFirstCandle: '2025-12-01T00:00:00.000Z',
        startTimeLastCandle: '2025-12-02T00:00:00.000Z',
      });
      return mockMethods.getStockBars.mock.calls.at(-1)?.[0].feed;
    };

    it('queries SIP history when the subscription allows it', async () => {
      mockMethods.getStockBarsLatest.mockResolvedValue({bars: {}});

      expect(await fetchFeed(), 'SIP covers every US exchange, not a single one').toBe('sip');
    });

    it('queries IEX history without a SIP subscription', async () => {
      mockMethods.getStockBarsLatest.mockRejectedValue(new Error('subscription does not permit'));

      expect(
        await fetchFeed(),
        'historical bars default to SIP, which refuses the last 15 minutes to a free plan'
      ).toBe('iex');
    });

    it('asks for prices that stay continuous across splits and spin-offs', async () => {
      mockMethods.getStockBarsLatest.mockResolvedValue({bars: {}});

      await new AlpacaMarketData(credentials).getCandles(pair, {
        intervalInMillis: 86_400_000,
        startTimeFirstCandle: '2025-12-01T00:00:00.000Z',
        startTimeLastCandle: '2025-12-02T00:00:00.000Z',
      });

      expect(
        mockMethods.getStockBars.mock.calls.at(-1)?.[0].adjustment,
        'Alpaca adjusts nothing unless asked, so a 2:1 split reaches every indicator as a 50% crash'
      ).toBe('split,spin-off');
    });
  });

  // Sequential: the tests share one mocked API and move the clock, which a parallel run would interleave.
  describe('getLatestCandle', {concurrent: false}, () => {
    /** 09:00 UTC is closed at the clock set below; 10:00 UTC is the bar still running. */
    const CLOSED = {c: 100, h: 101, l: 99, n: 1, o: 100, t: '2026-11-19T09:00:00Z', v: 10, vw: 100};
    const FORMING = {c: 200, h: 201, l: 199, n: 1, o: 200, t: '2026-11-19T10:00:00Z', v: 10, vw: 200};
    const HOURLY = [CLOSED, FORMING];

    it('withholds the bar that is still forming', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-11-19T10:30:00.000Z'));
      mockMethods.getStockBarsLatest.mockResolvedValue({bars: {AAPL: FORMING}});
      // Alpaca filters by the requested window server-side; a mock that ignores it would hide the bug.
      mockMethods.getStockBars.mockImplementation(async params => ({
        bars: {
          AAPL: HOURLY.filter(
            bar =>
              Date.parse(bar.t) >= Date.parse(String(params.start)) &&
              Date.parse(bar.t) <= Date.parse(String(params.end))
          ),
        },
        next_page_token: null,
      }));

      mockMethods.getStockBars.mockClear();

      const candle = await new AlpacaMarketData(credentials).getLatestCandle(pair, 3_600_000);

      expect(candle.close, 'Alpaca serves the in-progress bar, so the newest one it returns is half-built').toBe('100');
      expect(
        mockMethods.getStockBars.mock.calls.length,
        'the probe window already spans a closed bar, so no second walk is needed to reach it'
      ).toBe(1);
      vi.useRealTimers();
    });
  });

  // Sequential: the tests share one mocked API.
  describe('knows', {concurrent: false}, () => {
    const knows = (pair: TradingPair) => new AlpacaMarketData(credentials).knows(pair);

    it('does not know a stock without a latest bar', async () => {
      mockMethods.getStockBarsLatest.mockResolvedValue({bars: {}});
      expect(await knows(pair)).toBe(false);
    });

    it('does not know a stock in another currency, whose symbol may be a US company', async () => {
      mockMethods.getStockBarsLatest.mockClear();
      expect(await knows(new TradingPair('AAPL', 'EUR'))).toBe(false);
      expect(mockMethods.getStockBarsLatest).not.toHaveBeenCalled();
    });

    it('does not know a symbol it refuses for its spelling', async () => {
      mockMethods.getStockBarsLatest.mockRejectedValue(new SimplifiedHttpError({data: 'invalid symbol', status: 400}));
      expect(await knows(pair)).toBe(false);
    });

    it.each([401, 403, 429, 500])('throws on HTTP %i, which says nothing about the stock', async status => {
      mockMethods.getStockBarsLatest.mockRejectedValue(new SimplifiedHttpError({data: '', status}));
      await expect(knows(pair)).rejects.toThrow(String(status));
    });
  });

  // Sequential: the tests share one mocked API, so a queued probe result must not land in the other test.
  describe('watchCandles', {concurrent: false}, () => {
    const start = '2025-12-01T00:00:00.000Z';

    beforeEach(() => {
      FakeSocket.opened = [];
      FakeSocket.holdLogins = false;
      vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.stubGlobal('WebSocket', FakeSocket);
    });

    afterEach(() => vi.unstubAllGlobals());

    const watch = async () => {
      const marketData = new AlpacaMarketData(credentials);
      await marketData.watchCandles(pair, 60_000, start);
      marketData.disconnect();
      return FakeSocket.opened[0]?.url;
    };

    it('streams SIP when the subscription allows it', async () => {
      mockMethods.getStockBarsLatest.mockResolvedValue({bars: {}});

      expect(await watch()).toBe('wss://stream.data.alpaca.markets/v2/sip');
    });

    it('falls back to the IEX stream without a SIP subscription', async () => {
      mockMethods.getStockBarsLatest.mockRejectedValue(new Error('subscription does not permit'));

      expect(await watch()).toBe('wss://stream.data.alpaca.markets/v2/iex');
    });

    it('keeps a shared symbol streaming until the last account leaves, without disturbing another symbol', async () => {
      mockMethods.getStockBarsLatest.mockResolvedValue({bars: {}});
      const feed = {...credentials, apiKey: 'shared-feed'};
      const first = new AlpacaMarketData(feed);
      const second = new AlpacaMarketData(feed);
      const [firstTopic, secondTopic] = await Promise.all([
        first.watchCandles(pair, 60_000, start),
        second.watchCandles(pair, 60_000, start),
      ]);
      const otherTopic = await first.watchCandles(new TradingPair('MSFT', 'USD'), 60_000, start);
      const firstEmit = vi.spyOn(first, 'emit');
      const secondHeard = vi.fn();
      const otherHeard = vi.fn();
      second.on(secondTopic, secondHeard);
      first.on(otherTopic, otherHeard);

      expect(FakeSocket.opened).toHaveLength(1);
      const socket = FakeSocket.opened[0]!;
      socket.bar('AAPL');
      expect(firstEmit).toHaveBeenCalledWith(firstTopic, expect.objectContaining({base: 'AAPL'}));
      expect(secondHeard).toHaveBeenCalledTimes(1);
      expect(otherHeard).not.toHaveBeenCalled();

      first.unwatchCandles(firstTopic);
      first.unwatchCandles(firstTopic);
      expect(socket.requests).toEqual([
        {action: 'subscribe', bars: ['AAPL']},
        {action: 'subscribe', bars: ['MSFT']},
      ]);
      socket.bar('AAPL');
      expect(firstEmit, 'the removed topic no longer processes bars').toHaveBeenCalledTimes(1);
      expect(secondHeard).toHaveBeenCalledTimes(2);

      second.disconnect();
      expect(socket.requests.at(-1)).toEqual({action: 'unsubscribe', bars: ['AAPL']});
      socket.bar('AAPL');
      socket.bar('MSFT');
      expect(secondHeard).toHaveBeenCalledTimes(2);
      expect(otherHeard).toHaveBeenCalledTimes(1);
      first.disconnect();
      expect(socket.requests.at(-1)).toEqual({action: 'unsubscribe', bars: ['MSFT']});
      expect(socket.closed).toBe(true);
      expect(FakeSocket.opened).toHaveLength(1);
    });

    it('restores only the symbols still owned when a dropped connection returns', async () => {
      mockMethods.getStockBarsLatest.mockResolvedValue({bars: {}});
      const data = new AlpacaMarketData(credentials);
      const left = await data.watchCandles(pair, 60_000, start);
      const stayed = await data.watchCandles(new TradingPair('MSFT', 'USD'), 60_000, start);
      const heard = vi.fn();
      data.on(stayed, heard);
      FakeSocket.holdLogins = true;
      const stale = FakeSocket.opened[0]!;
      stale.close();
      data.unwatchCandles(left);
      const current = FakeSocket.opened[1]!;
      current.authorize();
      expect(current.requests).toEqual([{action: 'subscribe', bars: ['MSFT']}]);
      stale.bar('MSFT');
      current.bar('MSFT');
      expect(heard).toHaveBeenCalledOnce();
      data.disconnect();
      data.disconnect();
      expect(FakeSocket.opened.map(s => s.closed)).toEqual([true, true]);
    });

    it('leaves other users of an injected feed alone, including during login', async () => {
      mockMethods.getStockBarsLatest.mockResolvedValue({bars: {}});
      FakeSocket.holdLogins = true;
      const feed = getAlpacaMarketData(credentials);
      const broker = getAlpacaClient({...credentials, marketData: feed});
      const cancelled = broker.watchCandles(pair, 60_000, start);
      const active = feed.watchCandles(new TradingPair('MSFT', 'USD'), 60_000, start);
      await vi.waitFor(() => expect(FakeSocket.opened).toHaveLength(1));
      broker.disconnect();
      await expect(cancelled).rejects.toThrow('cancelled');
      const socket = FakeSocket.opened[0]!;
      socket.authorize();
      const topic = await active;
      expect(socket.requests).toEqual([{action: 'subscribe', bars: ['MSFT']}]);
      const brokerTopic = await broker.watchCandles(pair, 60_000, start);
      broker.on(brokerTopic, vi.fn());
      broker.disconnect();
      broker.disconnect();
      expect(broker.listenerCount(brokerTopic)).toBe(0);
      expect(socket.requests.at(-1)).toEqual({action: 'unsubscribe', bars: ['AAPL']});
      expect(socket.closed).toBe(false);
      const heard = vi.fn();
      feed.on(topic, heard);
      socket.bar('MSFT');
      expect(heard).toHaveBeenCalledOnce();
      feed.disconnect();
      expect(socket.closed).toBe(true);
    });

    it('keeps process shutdown under application control', () => {
      const signals = process.listenerCount('SIGINT');
      getAlpacaClient(credentials);
      getAlpacaMarketData(credentials);
      expect(process.listenerCount('SIGINT')).toBe(signals);
    });

    it('can retry the last unsubscribe when the socket fails to send it', async () => {
      mockMethods.getStockBarsLatest.mockResolvedValue({bars: {}});
      const data = new AlpacaMarketData({...credentials, apiKey: 'retry-feed'});
      const topic = await data.watchCandles(pair, 60_000, start);
      const socket = FakeSocket.opened[0]!;
      vi.spyOn(socket, 'send').mockImplementationOnce(() => {
        throw new Error('Send failed');
      });

      expect(() => data.unwatchCandles(topic)).toThrow('Send failed');
      data.unwatchCandles(topic);
      expect(socket.requests).toEqual([
        {action: 'subscribe', bars: ['AAPL']},
        {action: 'unsubscribe', bars: ['AAPL']},
      ]);
    });
  });

  describe('getRecentCandlesForPairs', {concurrent: false}, () => {
    const ONE_DAY = 86_400_000;

    function bar(openTimeInMillis: number) {
      return {c: 100, h: 101, l: 99, n: 1, o: 100, t: new Date(openTimeInMillis).toISOString(), v: 1, vw: 100};
    }

    it('asks for every symbol in one request instead of one request per symbol', async () => {
      mockMethods.getStockBarsLatest.mockResolvedValue({bars: {}});
      mockMethods.getStockBars.mockResolvedValue({bars: {}, next_page_token: null});
      const pairs = Array.from({length: 95}, (_unused, index) => new TradingPair(`SYM${index}`, 'USD'));

      await new AlpacaMarketData(credentials).getRecentCandlesForPairs(pairs, 10, ONE_DAY);

      const batches = mockMethods.getStockBars.mock.calls.map(([request]) => request.symbols.split(',').length);
      expect(batches, 'ninety-five symbols is one request, not ninety-five').toEqual([95]);
    });

    it('follows the page token, asking again for the same symbols', async () => {
      mockMethods.getStockBarsLatest.mockResolvedValue({bars: {}});
      mockMethods.getStockBars
        .mockResolvedValueOnce({bars: {}, next_page_token: 'second'})
        .mockResolvedValueOnce({bars: {}, next_page_token: null});
      const pairs = [new TradingPair('AAPL', 'USD'), new TradingPair('MSFT', 'USD')];

      await new AlpacaMarketData(credentials).getRecentCandlesForPairs(pairs, 10, ONE_DAY);

      const tokens = mockMethods.getStockBars.mock.calls.map(([request]) => request.page_token);
      expect(tokens, 'a page token continues the read rather than starting a new one').toEqual([undefined, 'second']);
    });

    it('withholds the bar that is still being built', async () => {
      mockMethods.getStockBarsLatest.mockResolvedValue({bars: {}});
      const closed = Date.now() - 2 * ONE_DAY;
      const forming = Date.now();
      mockMethods.getStockBars.mockResolvedValue({
        bars: {AAPL: [bar(closed), bar(forming)]},
        next_page_token: null,
      });

      const bySymbol = await new AlpacaMarketData(credentials).getRecentCandlesForPairs([pair], 10, ONE_DAY);

      expect(
        bySymbol.get('AAPL/USD'),
        'today\u2019s bar is still moving, so a caller acting on it would act on a price that changes'
      ).toHaveLength(1);
    });

    it('returns no more than the count asked for, newest last', async () => {
      mockMethods.getStockBarsLatest.mockResolvedValue({bars: {}});
      const start = Date.now() - 10 * ONE_DAY;
      mockMethods.getStockBars.mockResolvedValue({
        bars: {AAPL: Array.from({length: 6}, (_unused, index) => bar(start + index * ONE_DAY))},
        next_page_token: null,
      });

      const candles = (await new AlpacaMarketData(credentials).getRecentCandlesForPairs([pair], 2, ONE_DAY)).get(
        'AAPL/USD'
      );

      expect(candles).toHaveLength(2);
      expect(candles?.at(-1)?.openTimeInMillis).toBeGreaterThan(candles?.[0]?.openTimeInMillis ?? 0);
    });
  });
});
