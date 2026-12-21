import axios, {AxiosError, AxiosHeaders, type AxiosResponse, type InternalAxiosRequestConfig} from 'axios';
import {AlpacaAPI, shouldRetryAlpacaRequest} from './AlpacaAPI.js';

type Request = {method: string; url: string};

function httpError(status: number, data: unknown = {}, request?: Request): AxiosError {
  const config: InternalAxiosRequestConfig = {headers: new AxiosHeaders(), method: 'get', ...request};
  const response: AxiosResponse = {config, data, headers: new AxiosHeaders(), status, statusText: ''};
  return new AxiosError(`Request failed with status ${status}`, 'ERR_BAD_RESPONSE', config, undefined, response);
}

function networkError(code: string, request?: Request): AxiosError {
  const config: InternalAxiosRequestConfig = {headers: new AxiosHeaders(), method: 'get', ...request};
  return new AxiosError(`Network error: ${code}`, code, config);
}

describe('shouldRetryAlpacaRequest', () => {
  it('retries on rate limits (HTTP 429)', () => {
    expect(shouldRetryAlpacaRequest(httpError(429))).toBe(true);
  });

  it('retries on server errors (HTTP 503)', () => {
    expect(shouldRetryAlpacaRequest(httpError(503))).toBe(true);
  });

  it('retries on DNS/network errors (EAI_AGAIN)', () => {
    expect(shouldRetryAlpacaRequest(networkError('EAI_AGAIN'))).toBe(true);
  });

  it('does not retry client errors (HTTP 400)', () => {
    expect(shouldRetryAlpacaRequest(httpError(400))).toBe(false);
  });

  it('does not retry PDT-violation rejections (Alpaca code 40310100)', () => {
    expect(shouldRetryAlpacaRequest(httpError(403, {code: 40310100}))).toBe(false);
  });

  it('does not retry short-selling rejections (Alpaca code 40310000)', () => {
    expect(shouldRetryAlpacaRequest(httpError(403, {code: 40310000}))).toBe(false);
  });

  describe('order placement (POST /v2/orders)', () => {
    const placeOrder: Request = {method: 'post', url: '/v2/orders'};

    it('leaves a 503 for reconciliation by client order id', () => {
      expect(shouldRetryAlpacaRequest(httpError(503, {}, placeOrder))).toBe(false);
    });

    it('does not retry network errors (EAI_AGAIN)', () => {
      expect(shouldRetryAlpacaRequest(networkError('EAI_AGAIN', placeOrder))).toBe(false);
    });

    it('does not retry business rejections (Alpaca code 40310100)', () => {
      expect(shouldRetryAlpacaRequest(httpError(403, {code: 40310100}, placeOrder))).toBe(false);
    });
  });
});

describe('AlpacaAPI hosts', () => {
  const createdBaseURLs = (usePaperTrading: boolean) => {
    const createSpy = vi.spyOn(axios, 'create');
    // Tests run concurrently and share the spy; construction is synchronous, so its calls are contiguous.
    const before = createSpy.mock.calls.length;
    new AlpacaAPI({apiKey: 'test', apiSecret: 'test', usePaperTrading});
    return createSpy.mock.calls.slice(before).map(([config]) => config?.baseURL);
  };

  it('trades on the paper host but reads market data from the regular data host in paper mode', () => {
    expect(createdBaseURLs(true), 'the sandbox data host is for Broker API partners and rejects paper keys').toEqual([
      'https://paper-api.alpaca.markets',
      'https://data.alpaca.markets',
    ]);
  });

  it('uses the live hosts in live mode', () => {
    expect(createdBaseURLs(false)).toEqual(['https://api.alpaca.markets', 'https://data.alpaca.markets']);
  });
});

describe('CONTINUOUS_PRICE_ADJUSTMENT', () => {
  it('corrects the corporate actions that break a price series', () => {
    expect(
      AlpacaAPI.CONTINUOUS_PRICE_ADJUSTMENT.split(','),
      'splits and spin-offs restate the share count, so an unadjusted series shows a cliff that was never traded'
    ).toEqual(['split', 'spin-off']);
  });

  it('leaves cash dividends in place', () => {
    expect(
      AlpacaAPI.CONTINUOUS_PRICE_ADJUSTMENT,
      'adjusting for dividends invents prices that never traded and rewrites history on every payout'
    ).not.toContain('dividend');
  });
});

describe('getNews', () => {
  const createWithMarketDataAdapter = (adapter: (config: InternalAxiosRequestConfig) => Promise<AxiosResponse>) => {
    const createSpy = vi.spyOn(axios, 'create');
    const before = createSpy.mock.calls.length;
    const api = new AlpacaAPI({apiKey: 'test', apiSecret: 'test', usePaperTrading: true});
    const marketDataResult = createSpy.mock.results[before + 1];
    const marketDataClient = marketDataResult?.type === 'return' ? marketDataResult.value : undefined;
    if (!marketDataClient) {
      throw new Error('Expected AlpacaAPI to create a market-data client.');
    }
    marketDataClient.defaults.adapter = adapter;
    return api;
  };

  it('queries /v1beta1/news on the market-data client and parses the returned articles', async () => {
    let seenUrl: string | undefined;
    let seenParams: unknown;
    const api = createWithMarketDataAdapter(config => {
      seenUrl = config.url;
      seenParams = config.params;
      return Promise.resolve({
        config,
        data: {
          news: [
            {
              author: 'Benzinga Newsdesk',
              created_at: '2026-10-30T14:02:11Z',
              headline: 'Cloudflare Announces Partner Award',
              id: 41234567,
              images: [{size: 'large', url: 'https://example.com/img.png'}],
              source: 'benzinga',
              summary: 'Cloudflare received an industry award.',
              symbols: ['NET'],
              updated_at: '2026-10-30T14:05:00Z',
              url: 'https://example.com/news/41234567',
            },
          ],
          next_page_token: null,
        },
        headers: new AxiosHeaders(),
        status: 200,
        statusText: 'OK',
      });
    });

    const response = await api.getNews({
      exclude_contentless: true,
      limit: 5,
      start: '2026-10-27T14:02:11.000Z',
      symbols: 'NET',
    });

    expect(seenUrl).toBe('/v1beta1/news');
    expect(seenParams).toEqual({
      exclude_contentless: true,
      limit: 5,
      start: '2026-10-27T14:02:11.000Z',
      symbols: 'NET',
    });
    expect(response.news).toHaveLength(1);
    expect(response.news[0]?.headline).toBe('Cloudflare Announces Partner Award');
    expect(response.next_page_token).toBeNull();
  });

  it('accepts an empty news response', async () => {
    const api = createWithMarketDataAdapter(config =>
      Promise.resolve({
        config,
        data: {news: [], next_page_token: null},
        headers: new AxiosHeaders(),
        status: 200,
        statusText: 'OK',
      })
    );

    const response = await api.getNews({symbols: 'NET'});

    expect(response).toEqual({news: [], next_page_token: null});
  });

  it('rejects a malformed news payload', async () => {
    const api = createWithMarketDataAdapter(config =>
      Promise.resolve({
        config,
        data: {news: [{id: 'not-a-number'}], next_page_token: null},
        headers: new AxiosHeaders(),
        status: 200,
        statusText: 'OK',
      })
    );

    await expect(api.getNews({symbols: 'NET'}), 'invalid article shape must fail schema validation').rejects.toThrow();
  });
});
