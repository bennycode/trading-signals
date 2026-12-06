import {describe, expect, it, onTestFinished, vi} from 'vitest';
import type {Fill} from '../Broker.js';
import type {Trading212API} from './api/Trading212API.js';
import type {HistoryOrder} from './api/schema/HistoryOrderSchema.js';
import {Trading212OrderStatus, type Order} from './api/schema/OrderSchema.js';
import {Trading212Symbols} from './Trading212Symbols.js';
import {watchTrading212Fills} from './Trading212FillWatch.js';

const MINUTE = 60_000;

const filled = (id: number, ticker = 'NET_US_EQ'): HistoryOrder => ({
  fill: {filledAt: '2026-12-07T15:00:00Z', price: 338.1, quantity: -2, walletImpact: {currency: 'EUR'}},
  order: {id, status: Trading212OrderStatus.FILLED, ticker, type: 'STOP'},
});

const working = (id: number, ticker = 'NET_US_EQ'): Order => ({
  creationTime: '2026-12-01T15:00:00Z',
  id,
  quantity: -2,
  status: Trading212OrderStatus.NEW,
  stopPrice: 300,
  strategy: 'QUANTITY',
  ticker,
  type: 'STOP',
});

/** An account whose history and open orders the test sets as it goes. */
function account() {
  const state = {history: [] as HistoryOrder[], open: [] as Order[]};
  const api = {
    getHistoryOrdersPage: vi.fn<Trading212API['getHistoryOrdersPage']>(async options => ({
      items: state.history.filter(item => !options?.ticker || item.order.ticker === options.ticker),
      nextPagePath: null,
    })),
    getOrders: vi.fn<Trading212API['getOrders']>(async () => state.open),
  };
  const source = {
    accountCurrency: async () => 'EUR',
    api,
    intervalMs: MINUTE,
    symbols: async () =>
      new Trading212Symbols([
        {addedOn: '', currencyCode: 'USD', name: 'Cloudflare', shortName: 'NET', ticker: 'NET_US_EQ', type: 'STOCK'},
      ]),
  };
  const heard: Fill[] = [];
  const errors: unknown[] = [];
  const listener = {error: (error: unknown) => errors.push(error), fill: (fill: Fill) => heard.push(fill)};
  return {api, errors, heard, listener, source, state};
}

function fakeTime() {
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
  });
}

describe('watchTrading212Fills', {concurrent: false}, () => {
  it('reports a new fill under its symbol, once', async () => {
    fakeTime();
    const {heard, listener, source, state} = account();
    const leave = await watchTrading212Fills('new', source, listener);

    state.history = [filled(11)];
    await vi.advanceTimersByTimeAsync(2 * MINUTE);

    expect(heard.map(fill => `${fill.order_id} ${fill.pair.asString('/')}`)).toEqual(['11 NET/USD']);
    leave();
  });

  it('reports a resting stop that fills after a newer order did', async () => {
    fakeTime();
    const {heard, listener, source, state} = account();
    // NET's order 3 filled before watching began, and is no news.
    state.history = [filled(20, 'AAPL_US_EQ'), filled(3)];
    state.open = [working(5)];
    const leave = await watchTrading212Fills('resting', source, listener);

    // Stop 5 fires, though order 20 filled after it was placed: its id is below every one seen.
    state.history = [filled(20, 'AAPL_US_EQ'), filled(5), filled(3)];
    state.open = [];
    await vi.advanceTimersByTimeAsync(MINUTE);

    expect(heard.map(fill => fill.order_id)).toEqual(['5']);
    leave();
  });

  it('looks again for a stop that stopped working before its fill showed in the history', async () => {
    fakeTime();
    const {heard, listener, source, state} = account();
    state.history = [filled(20, 'AAPL_US_EQ')];
    state.open = [working(5)];
    const leave = await watchTrading212Fills('pending', source, listener);

    state.open = [];
    await vi.advanceTimersByTimeAsync(MINUTE);
    state.history = [filled(20, 'AAPL_US_EQ'), filled(5)];
    await vi.advanceTimersByTimeAsync(MINUTE);

    expect(heard.map(fill => fill.order_id)).toEqual(['5']);
    leave();
  });

  it('reads the history only up to what it has seen, once a fill moved it on', async () => {
    fakeTime();
    const {api, listener, source} = account();
    api.getHistoryOrdersPage.mockResolvedValueOnce({items: [filled(10)], nextPagePath: null});
    const leave = await watchTrading212Fills('cursor', source, listener);
    // Order 12 fills, so its page leads, ahead of the one holding 10, which was seen at the start.
    api.getHistoryOrdersPage.mockImplementation(async options =>
      options?.nextPath
        ? {items: [filled(11), filled(10)], nextPagePath: null}
        : {items: [filled(12)], nextPagePath: '/older'}
    );
    await vi.advanceTimersByTimeAsync(MINUTE);
    const before = api.getHistoryOrdersPage.mock.calls.length;

    await vi.advanceTimersByTimeAsync(MINUTE);

    expect(api.getHistoryOrdersPage.mock.calls.length - before, 'its first page shows a fill already seen').toBe(1);
    leave();
  });

  it('waits for the details of a fill that shows as filled without them', async () => {
    fakeTime();
    const {heard, listener, source, state} = account();
    state.history = [filled(20, 'AAPL_US_EQ')];
    state.open = [working(5)];
    const leave = await watchTrading212Fills('details', source, listener);

    state.open = [];
    state.history = [
      filled(20, 'AAPL_US_EQ'),
      {order: {id: 5, status: Trading212OrderStatus.FILLED, ticker: 'NET_US_EQ'}},
    ];
    await vi.advanceTimersByTimeAsync(MINUTE);
    state.history = [filled(20, 'AAPL_US_EQ'), filled(5)];
    await vi.advanceTimersByTimeAsync(MINUTE);

    expect(heard.map(fill => fill.order_id)).toEqual(['5']);
    leave();
  });

  it("reads further back in an instrument's history for an older stop", async () => {
    fakeTime();
    const {api, heard, listener, source, state} = account();
    state.history = [filled(20, 'AAPL_US_EQ')];
    state.open = [working(5)];
    const leave = await watchTrading212Fills('pages', source, listener);
    state.open = [];
    api.getHistoryOrdersPage.mockImplementation(async options => {
      if (options?.ticker) {
        return {items: [filled(30)], nextPagePath: '/older'};
      }
      if (options?.nextPath === '/older') {
        return {items: [filled(5)], nextPagePath: null};
      }
      return {items: state.history, nextPagePath: null};
    });

    await vi.advanceTimersByTimeAsync(MINUTE);

    expect(heard.map(fill => fill.order_id)).toEqual(['5']);
    leave();
  });

  it('asks the history once for an instrument whose stops all stopped working together', async () => {
    fakeTime();
    const {api, listener, source, state} = account();
    state.history = [filled(20, 'AAPL_US_EQ')];
    state.open = [working(5), working(6)];
    const leave = await watchTrading212Fills('batch', source, listener);
    const before = api.getHistoryOrdersPage.mock.calls.length;

    state.history = [filled(20, 'AAPL_US_EQ'), filled(5), filled(6)];
    state.open = [];
    await vi.advanceTimersByTimeAsync(MINUTE);

    expect(
      api.getHistoryOrdersPage.mock.calls.length - before,
      'the regular read, and one for the instrument, which the endpoint allows once a minute'
    ).toBeLessThanOrEqual(2);
    leave();
  });

  it('keeps a fill for the next poll when the names could not be read', async () => {
    fakeTime();
    const {heard, listener, source, state} = account();
    const names = vi.fn(source.symbols).mockRejectedValueOnce(new Error('Trading212 is busy'));
    const leave = await watchTrading212Fills('names', {...source, symbols: names}, listener);

    state.history = [filled(11)];
    await vi.advanceTimersByTimeAsync(2 * MINUTE);

    expect(heard.map(fill => fill.order_id)).toEqual(['11']);
    leave();
  });

  it('reports a fill once, though it is both a new order and one that stopped working', async () => {
    fakeTime();
    const {heard, listener, source, state} = account();
    state.open = [working(11)];
    const leave = await watchTrading212Fills('both', source, listener);

    state.history = [filled(11)];
    state.open = [];
    await vi.advanceTimersByTimeAsync(3 * MINUTE);

    expect(heard.map(fill => fill.order_id)).toEqual(['11']);
    leave();
  });

  it('polls an account once for every broker watching it, and stops once the last one leaves', async () => {
    fakeTime();
    const first = account();
    const second = {...first.listener, fill: vi.fn()};
    const leaveFirst = await watchTrading212Fills('shared', first.source, first.listener);
    const leaveSecond = await watchTrading212Fills('shared', first.source, second);
    const started = first.api.getHistoryOrdersPage.mock.calls.length;

    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(first.api.getHistoryOrdersPage.mock.calls.length - started, 'one request a minute').toBe(1);

    leaveFirst();
    leaveSecond();
    await vi.advanceTimersByTimeAsync(3 * MINUTE);
    expect(first.api.getHistoryOrdersPage.mock.calls.length - started, 'nobody watches any more').toBe(1);
  });

  it('tells nobody of a failure once everybody left, though the request was under way', async () => {
    fakeTime();
    const {api, errors, listener, source} = account();
    const leave = await watchTrading212Fills('late', source, listener);
    const answer = Promise.withResolvers<never>();
    api.getHistoryOrdersPage.mockReturnValueOnce(answer.promise);

    await vi.advanceTimersByTimeAsync(MINUTE);
    leave();
    answer.reject(new Error('Trading212 is busy'));
    await vi.advanceTimersByTimeAsync(0);

    expect(errors, 'an error nobody hears would end the process').toEqual([]);
  });

  it('starts again for the next watcher when starting failed', async () => {
    const {api, listener, source} = account();
    api.getOrders.mockRejectedValueOnce(new Error('403 Forbidden'));

    await expect(watchTrading212Fills('retry', source, listener)).rejects.toThrow('403');
    const leave = await watchTrading212Fills('retry', source, listener);

    expect(api.getOrders).toHaveBeenCalledTimes(2);
    leave();
  });
});
