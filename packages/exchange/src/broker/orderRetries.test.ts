import axios, {AxiosError, type AxiosAdapter, type InternalAxiosRequestConfig} from 'axios';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {z} from 'zod';
import {SimplifiedHttpError} from '../util/SimplifiedHttpError.js';
import {AmbiguousOrderError} from './AmbiguousOrderError.js';
import {AlpacaAPI} from './alpaca/api/AlpacaAPI.js';
import {IbkrAPI} from './ibkr/api/IbkrAPI.js';
import {Trading212API} from './trading212/api/Trading212API.js';

const credentials = {apiKey: 'test', apiSecret: 'test-secret', usePaperTrading: true};
const alpacaOrder = {
  client_order_id: 'ticket',
  qty: '1',
  side: 'buy',
  symbol: 'AAPL',
  time_in_force: 'day',
  type: 'market',
};
const ibkrOrder = {cOID: 'ticket', conid: 123, orderType: 'MKT', quantity: 1, side: 'BUY', tif: 'DAY'};
const trading212Order = {quantity: 1, ticker: 'AAPL_US_EQ'};
const limit = {...trading212Order, limitPrice: 100, timeValidity: 'DAY'} as const;
const stop = {...trading212Order, stopPrice: 99, timeValidity: 'DAY'} as const;

function response(config: InternalAxiosRequestConfig, data: unknown, status = 200) {
  return {config, data, headers: {}, status, statusText: ''};
}

/** The first request arrives, but the client loses its answer. A second attempt gets a normal response. */
function fakeTransport(firstStatus: number, next: unknown = []) {
  const adapter = vi.fn<AxiosAdapter>().mockImplementation(async config => response(config, next));
  adapter.mockImplementationOnce(async config => {
    if (firstStatus === 0) {
      throw new AxiosError('socket hang up', 'ECONNRESET', config);
    }
    if (firstStatus === 200) {
      return response(config, 'truncated');
    }
    throw new AxiosError('request failed', 'ERR_BAD_RESPONSE', config, undefined, response(config, {}, firstStatus));
  });
  const create = axios.create;
  vi.spyOn(axios, 'create').mockImplementation(options => create({...options, adapter}));
  return adapter;
}

describe('order retry policies', {concurrent: false}, () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const writes = [
    {name: 'Trading212 market', send: () => new Trading212API(credentials).placeMarketOrder(trading212Order)},
    {name: 'Trading212 limit', send: () => new Trading212API(credentials).placeLimitOrder(limit)},
    {name: 'Trading212 stop', send: () => new Trading212API(credentials).placeStopOrder(stop)},
    {
      name: 'Trading212 stop-limit',
      send: () => new Trading212API(credentials).placeStopLimitOrder({...stop, ...limit}),
    },
    {clientOrderId: 'ticket', name: 'Alpaca submission', send: () => new AlpacaAPI(credentials).postOrder(alpacaOrder)},
    {name: 'Alpaca replacement', send: () => new AlpacaAPI(credentials).patchOrder('previous', {qty: '2'})},
    {clientOrderId: 'ticket', name: 'IBKR submission', send: () => new IbkrAPI().submitOrder('U1', ibkrOrder)},
    {
      clientOrderId: 'ticket',
      name: 'IBKR confirmation',
      send: () => new IbkrAPI().replyToOrderMessage('prompt', true, 'ticket'),
    },
  ];

  describe.each(writes)('$name', ({clientOrderId, send}) => {
    it.each([0, 408, 503, 200])(
      'reports an ambiguous outcome without replaying the request (status %i)',
      async status => {
        const adapter = fakeTransport(status);
        const result = send().catch((error: unknown) => error);
        await vi.runAllTimersAsync();
        const error = await result;

        expect(adapter).toHaveBeenCalledTimes(1);
        if (!(error instanceof AmbiguousOrderError)) {
          throw new Error('Expected an ambiguous order outcome', {cause: error});
        }
        expect(error.clientOrderId).toBe(clientOrderId);
        if (status === 200) {
          expect(error.cause).toBeInstanceOf(z.ZodError);
        } else {
          expect(error.cause).toBeInstanceOf(SimplifiedHttpError);
          expect(error.cause).toMatchObject({status});
          expect(error.cause).not.toHaveProperty('config');
        }
      }
    );
  });

  it('does not reissue an IBKR order when an unrelated field mentions the bridge', async () => {
    const api = new IbkrAPI();
    const adapter = vi.fn<AxiosAdapter>().mockImplementation(async config => {
      const body = {cOID: 'no bridge', error: 'unknown outcome'};
      throw new AxiosError('request failed', 'ERR_BAD_RESPONSE', config, undefined, response(config, body, 503));
    });
    api.defaults.adapter = adapter;
    const result = api.submitOrder('U1', {...ibkrOrder, cOID: 'no bridge'}).catch((error: unknown) => error);
    await vi.runAllTimersAsync();
    expect(await result).toBeInstanceOf(AmbiguousOrderError);
    expect(adapter).toHaveBeenCalledTimes(1);
  });

  it('reopens the IBKR session when the gateway explicitly refused to route the order', async () => {
    const api = new IbkrAPI();
    const adapter = vi
      .fn<AxiosAdapter>()
      .mockImplementationOnce(async config => {
        const refusal = response(config, {error: 'Bad Request: no bridge'}, 400);
        throw new AxiosError('request failed', 'ERR_BAD_REQUEST', config, undefined, refusal);
      })
      .mockImplementationOnce(async config => response(config, {authenticated: true}))
      .mockImplementationOnce(async config => response(config, [{order_id: 'accepted'}]));
    api.defaults.adapter = adapter;
    await expect(api.submitOrder('U1', ibkrOrder)).resolves.toEqual([{order_id: 'accepted'}]);
    const orders = '/v1/api/iserver/account/U1/orders';
    expect(adapter.mock.calls.map(([config]) => config.url)).toEqual([orders, IbkrAPI.URL.SESSION_INIT, orders]);
    expect(adapter.mock.calls[2]?.[0].data).toBe(adapter.mock.calls[0]?.[0].data);
  });

  it('returns the client order id that was actually sent to Alpaca', async () => {
    const adapter = fakeTransport(0);
    const api = new AlpacaAPI(credentials);
    await expect(api.postOrder(alpacaOrder)).rejects.toMatchObject({clientOrderId: alpacaOrder.client_order_id});
    expect(adapter.mock.calls[0]?.[0].data).toEqual(JSON.stringify(alpacaOrder));
  });

  it.each([403, 422, 429])('passes an explicit refusal through unchanged (status %i)', async status => {
    const adapter = fakeTransport(status);
    const error = await new Trading212API(credentials)
      .placeMarketOrder(trading212Order)
      .catch((cause: unknown) => cause);

    expect(adapter).toHaveBeenCalledTimes(1);
    expect(error).toBeInstanceOf(SimplifiedHttpError);
    expect(error).toMatchObject({status});
  });

  it('rejects invalid input before sending it', async () => {
    const adapter = fakeTransport(0);
    const api = new Trading212API(credentials);
    await expect(api.placeMarketOrder({...trading212Order, quantity: NaN})).rejects.toThrow(z.ZodError);
    expect(adapter).not.toHaveBeenCalled();
  });

  it.each([
    {data: [], name: 'Trading212 orders', read: () => new Trading212API(credentials).getOrders()},
    {data: [], name: 'Alpaca orders', read: () => new AlpacaAPI(credentials).getOrders({status: 'open'})},
    {data: {orders: []}, name: 'IBKR orders', read: () => new IbkrAPI().getLiveOrders()},
    {
      data: {commission: '1'},
      name: 'IBKR order preview (POST)',
      read: () => new IbkrAPI().previewOrder('U1', ibkrOrder),
    },
  ])('retries a lost answer when reading $name', async ({data, read}) => {
    const adapter = fakeTransport(0, data);
    const result = read();
    await vi.runAllTimersAsync();

    await expect(result).resolves.toEqual(data);
    expect(adapter).toHaveBeenCalledTimes(2);
  });
});
