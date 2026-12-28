import axios, {AxiosError, type AxiosAdapter} from 'axios';
import {AlpacaDataAPI} from './AlpacaDataAPI.js';

describe('CONTINUOUS_PRICE_ADJUSTMENT', () => {
  it('corrects the corporate actions that break a price series', () => {
    expect(
      AlpacaDataAPI.CONTINUOUS_PRICE_ADJUSTMENT.split(','),
      'splits and spin-offs restate the share count, so an unadjusted series shows a cliff that was never traded'
    ).toEqual(['split', 'spin-off']);
  });

  it('leaves cash dividends in place', () => {
    expect(
      AlpacaDataAPI.CONTINUOUS_PRICE_ADJUSTMENT,
      'adjusting for dividends invents prices that never traded and rewrites history on every payout'
    ).not.toContain('dividend');
  });
});

describe('getNews', {concurrent: false}, () => {
  it('asks the market-data host for the news and accepts an article without a link', async () => {
    const article = {
      author: 'Benzinga Newsdesk',
      created_at: '2026-10-30T14:02:11Z',
      headline: 'Cloudflare Announces Partner Award',
      id: 41234567,
      source: 'benzinga',
      summary: '',
      symbols: ['NET'],
      updated_at: '2026-10-30T14:05:00Z',
      url: null,
    };
    const request = vi
      .spyOn(axios.Axios.prototype, 'request')
      .mockResolvedValue({data: {news: [article], next_page_token: null}});
    const params = {exclude_contentless: true, limit: 5, start: '2026-10-27T14:02:11.000Z', symbols: 'NET'};

    const {news} = await new AlpacaDataAPI({apiKey: 'test', apiSecret: 'test'}).getNews(params);

    expect(news).toEqual([article]);
    expect(request).toHaveBeenCalledWith(expect.objectContaining({params, url: '/v1beta1/news'}));
    expect(request.mock.contexts[0]).toMatchObject({defaults: {baseURL: 'https://data.alpaca.markets'}});
  });
});

describe('retries', {concurrent: false}, () => {
  it.each([
    {attempts: 2, status: 429},
    {attempts: 2, status: 503},
    {attempts: 1, status: 403},
  ])('asks $attempts time(s) when the first answer is $status', async ({attempts, status}) => {
    vi.useFakeTimers();
    try {
      const adapter = vi.fn<AxiosAdapter>(async config => ({
        config,
        data: {bars: {}},
        headers: {},
        status: 200,
        statusText: '',
      }));
      adapter.mockImplementationOnce(async config => {
        const response = {config, data: {}, headers: {}, status, statusText: ''};
        throw new AxiosError('Refused', 'ERR_BAD_RESPONSE', config, undefined, response);
      });
      const {create} = axios;
      vi.spyOn(axios, 'create').mockImplementationOnce(config => create({...config, adapter}));

      const result = new AlpacaDataAPI({apiKey: 'test', apiSecret: 'test'})
        .getStockBarsLatest({symbols: 'AAPL'})
        .catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(1_000);
      await result;

      expect(adapter).toHaveBeenCalledTimes(attempts);
    } finally {
      vi.useRealTimers();
    }
  });
});
