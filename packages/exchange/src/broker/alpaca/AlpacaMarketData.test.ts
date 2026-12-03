import {describe, expect, it, vi} from 'vitest';
import {TradingPair} from '../TradingPair.js';
import type {AlpacaAPI} from './api/AlpacaAPI.js';
import type * as AlpacaWebSocketModule from './AlpacaWebSocket.js';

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

const mockWebSocket = {
  connect: vi.fn<(credentials: unknown, source: string) => Promise<{connectionId: string}>>().mockResolvedValue({
    connectionId: 'connection-1',
  }),
  subscribeToBars: vi.fn(),
  unsubscribeFromBars: vi.fn(),
};

vi.mock(
  import('./AlpacaWebSocket.js'),
  () => ({alpacaWebSocket: mockWebSocket}) as unknown as typeof AlpacaWebSocketModule
);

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

  // Sequential: the tests share one mocked API, so a queued probe result must not land in the other test.
  describe('watchCandles', {concurrent: false}, () => {
    const watch = async () => {
      const marketData = new AlpacaMarketData(credentials);
      await marketData.watchCandles(pair, 60_000, '2025-12-01T00:00:00.000Z');
      return mockWebSocket.connect.mock.calls.at(-1)?.[1];
    };

    it('streams SIP when the subscription allows it', async () => {
      mockMethods.getStockBarsLatest.mockResolvedValue({bars: {}});

      expect(await watch()).toBe('v2/sip');
    });

    it('falls back to the IEX stream without a SIP subscription', async () => {
      mockMethods.getStockBarsLatest.mockRejectedValue(new Error('subscription does not permit'));

      expect(await watch()).toBe('v2/iex');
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
