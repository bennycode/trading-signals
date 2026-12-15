import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {FakeAlpacaSocket as FakeSocket} from '../../fixtures/FakeAlpacaSocket.js';
import {getAlpacaClient} from './getAlpacaClient.js';

const credentials = {apiKey: 'key', apiSecret: 'secret', usePaperTrading: true};
const listen = {action: 'listen', data: {streams: ['trade_updates']}};

const tradeUpdate = {
  data: {
    event: 'fill',
    order: {
      asset_class: 'us_equity',
      asset_id: '78856c3d-67c8-43bc-8cd4-e95b686cf741',
      canceled_at: null,
      client_order_id: 'bb5de406-f656-4b51-9e64-03dfda718ff8',
      created_at: '2023-08-21T15:57:26.195019Z',
      expired_at: null,
      extended_hours: false,
      failed_at: null,
      filled_at: '2023-08-21T15:57:26.842893Z',
      filled_avg_price: '62.5',
      filled_qty: '2',
      id: 'b5bb0958-095f-4fa7-8ed5-294d027a9a7d',
      legs: null,
      limit_price: null,
      notional: null,
      qty: '2',
      replaced_at: null,
      replaced_by: null,
      replaces: null,
      side: 'buy',
      status: 'filled',
      stop_price: null,
      submitted_at: '2023-08-21T15:57:26.200646Z',
      symbol: 'SHOP',
      time_in_force: 'day',
      type: 'market',
      updated_at: '2023-08-21T15:57:26.842893Z',
    },
  },
  stream: 'trade_updates',
};

// The socket stand-in is global. Each test drives its own authentication and transport events.
describe('Alpaca trading stream', {concurrent: false}, () => {
  beforeEach(() => {
    FakeSocket.opened = [];
    FakeSocket.holdLogins = false;
    vi.stubGlobal('WebSocket', FakeSocket);
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('shares one opening socket across brokers and closes it only when the last watch leaves', async () => {
    const first = getAlpacaClient(credentials);
    const second = getAlpacaClient(credentials);
    const [a, b, c] = await Promise.all([first.watchOrders(), first.watchOrders(), second.watchOrders()]);
    const socket = FakeSocket.opened[0]!;
    expect(FakeSocket.opened).toHaveLength(1);
    expect(socket.requests).toEqual([listen]);

    const heard = vi.fn();
    const removed = vi.fn();
    first.on(a, removed);
    first.on(b, removed);
    second.on(c, heard);
    first.unwatchOrders(a);
    first.unwatchOrders(a);
    socket.receive(tradeUpdate);
    expect(removed).toHaveBeenCalledOnce();
    first.disconnect();
    first.disconnect();
    expect(first.listenerCount(b)).toBe(0);
    expect(socket.closed).toBe(false);
    socket.receive(tradeUpdate);
    expect(removed).toHaveBeenCalledOnce();
    expect(heard).toHaveBeenCalledTimes(2);

    second.unwatchOrders(c);
    second.disconnect();
    expect(FakeSocket.opened.map(s => s.closed)).toEqual([true]);
  });

  it('restores active listeners and joins a new watch to the same reconnect', async () => {
    const first = getAlpacaClient(credentials);
    const second = getAlpacaClient(credentials);
    const heard = vi.fn();
    first.on(await first.watchOrders(), heard);

    FakeSocket.holdLogins = true;
    const stale = FakeSocket.opened[0]!;
    stale.close();
    const joining = second.watchOrders();
    expect(FakeSocket.opened).toHaveLength(2);
    const current = FakeSocket.opened[1]!;
    current.authorize();
    const alsoHeard = vi.fn();
    second.on(await joining, alsoHeard);
    expect(current.requests).toEqual([listen]);

    stale.receive(tradeUpdate);
    current.receive(tradeUpdate);
    expect(heard).toHaveBeenCalledOnce();
    expect(alsoHeard).toHaveBeenCalledOnce();
    first.disconnect();
    second.disconnect();
  });

  it('closes a pending reconnect without reviving it on late authorization', async () => {
    const broker = getAlpacaClient(credentials);
    await broker.watchOrders();
    FakeSocket.holdLogins = true;
    FakeSocket.opened[0]!.close();
    const pending = FakeSocket.opened[1]!;
    broker.disconnect();
    pending.authorize();
    expect(pending.requests).toEqual([]);
    expect(FakeSocket.opened.map(s => s.closed)).toEqual([true, true]);
  });

  it('can cancel one pending login without cancelling another broker', async () => {
    FakeSocket.holdLogins = true;
    const first = getAlpacaClient(credentials);
    const second = getAlpacaClient(credentials);
    const cancelled = first.watchOrders();
    const active = second.watchOrders();
    first.disconnect();
    await expect(cancelled).rejects.toThrow('cancelled');
    const socket = FakeSocket.opened[0]!;
    socket.authorize();
    await active;
    expect(socket.requests).toEqual([listen]);
    expect(socket.closed).toBe(false);
    second.disconnect();
    expect(socket.closed).toBe(true);
  });

  it('rejects unauthorized watches and lets a later attempt start cleanly', async () => {
    FakeSocket.holdLogins = true;
    const broker = getAlpacaClient(credentials);
    const pending = broker.watchOrders();
    FakeSocket.opened[0]!.receive({data: {status: 'unauthorized'}, stream: 'authorization'});
    await expect(pending).rejects.toMatchObject({code: 'unauthorized'});
    expect(FakeSocket.opened[0]!.closed).toBe(true);
    FakeSocket.holdLogins = false;
    await broker.watchOrders();
    expect(FakeSocket.opened[1]!.requests).toEqual([listen]);
    broker.disconnect();
  });

  it('retries an interrupted login once per key and cancels the next retry on disconnect', async () => {
    vi.useFakeTimers();
    FakeSocket.holdLogins = true;
    const broker = getAlpacaClient(credentials);
    const pending = broker.watchOrders();
    FakeSocket.opened[0]!.close();
    const another = broker.watchOrders();
    expect(FakeSocket.opened).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(FakeSocket.opened).toHaveLength(2);
    FakeSocket.opened[1]!.close();
    broker.disconnect();
    await expect(pending).rejects.toThrow('cancelled');
    await expect(another).rejects.toThrow('cancelled');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(FakeSocket.opened).toHaveLength(2);
  });

  it('retries a transient login error without restoring an abandoned listener', async () => {
    vi.useFakeTimers();
    FakeSocket.holdLogins = true;
    const broker = getAlpacaClient(credentials);
    const pending = broker.watchOrders();
    const stale = FakeSocket.opened[0]!;
    stale.dispatchEvent(new Event('error'));
    expect(stale.closed).toBe(true);
    stale.authorize();
    expect(stale.requests).toEqual([]);
    FakeSocket.holdLogins = false;
    await vi.advanceTimersByTimeAsync(30_000);
    const topic = await pending;
    const heard = vi.fn();
    broker.on(topic, heard);
    FakeSocket.opened[1]!.receive(tradeUpdate);
    expect(heard).toHaveBeenCalledOnce();
    broker.disconnect();
    expect(FakeSocket.opened.map(s => s.closed)).toEqual([true, true]);
  });

  it('isolates paper and live trading streams', async () => {
    const paper = getAlpacaClient(credentials);
    const live = getAlpacaClient({...credentials, usePaperTrading: false});
    await Promise.all([paper.watchOrders(), live.watchOrders()]);
    expect(FakeSocket.opened.map(s => s.url)).toEqual([
      'wss://paper-api.alpaca.markets/stream',
      'wss://api.alpaca.markets/stream',
    ]);
    paper.disconnect();
    live.disconnect();
  });
});
