import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {alpacaTradingWebSocket} from './AlpacaTradingWebSocket.js';

/** Stands in for Alpaca's trading stream: authorizes every login and lets a test drop the socket. */
class FakeSocket extends EventTarget {
  static opened: FakeSocket[] = [];
  /** Leaves logins unanswered until {@link authorize}, like a network that is slow to come back. */
  static holdLogins = false;
  binaryType = 'blob';
  closed = false;

  constructor() {
    super();
    FakeSocket.opened.push(this);
    queueMicrotask(() => this.dispatchEvent(new Event('open')));
  }

  send(raw: string): void {
    const sent: unknown = JSON.parse(raw);
    if (
      typeof sent === 'object' &&
      sent !== null &&
      'action' in sent &&
      sent.action === 'auth' &&
      !FakeSocket.holdLogins
    ) {
      this.authorize();
    }
  }

  authorize(): void {
    this.receive({data: {status: 'authorized'}, stream: 'authorization'});
  }

  receive(message: unknown): void {
    this.dispatchEvent(new MessageEvent('message', {data: JSON.stringify(message)}));
  }

  close(): void {
    this.closed = true;
    this.dispatchEvent(new Event('close'));
  }
}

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

// Sequential: the socket stand-in is one global, and both tests count what it opened.
describe('alpacaTradingWebSocket', {concurrent: false}, () => {
  let authenticated: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    FakeSocket.opened = [];
    FakeSocket.holdLogins = false;
    vi.stubGlobal('WebSocket', FakeSocket);
    authenticated = vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reconnects a dropped socket, and its listeners hear trade updates again', async () => {
    const credentials = {apiKey: 'reconnect-key', apiSecret: 'secret', usePaperTrading: true};
    const {connectionId} = await alpacaTradingWebSocket.connect(credentials);
    const heard = vi.fn();
    alpacaTradingWebSocket.onTradeUpdate(connectionId, heard);

    FakeSocket.opened[0]?.close();
    await vi.waitFor(() => expect(authenticated, 'logged in once more on a new socket').toHaveBeenCalledTimes(2));
    FakeSocket.opened[1]?.receive(tradeUpdate);

    expect(heard, 'the listener follows the connection to its new socket').toHaveBeenCalledTimes(1);
    expect((await alpacaTradingWebSocket.connect(credentials)).connectionId, 'the same connection, not a new one').toBe(
      connectionId
    );
    expect(FakeSocket.opened, 'asking again reuses the reconnected socket').toHaveLength(2);
    alpacaTradingWebSocket.disconnect(connectionId);
  });

  it('opens one socket for a key asked for twice while it is still logging in', async () => {
    FakeSocket.holdLogins = true;
    const credentials = {apiKey: 'twice-key', apiSecret: 'secret', usePaperTrading: true};

    const first = alpacaTradingWebSocket.connect(credentials);
    const second = alpacaTradingWebSocket.connect(credentials);
    await vi.waitFor(() => expect(FakeSocket.opened).toHaveLength(1));
    FakeSocket.opened[0]?.authorize();
    const [a, b] = await Promise.all([first, second]);

    expect(FakeSocket.opened, 'Alpaca allows one connection per key').toHaveLength(1);
    expect(b.connectionId).toBe(a.connectionId);
    alpacaTradingWebSocket.disconnect(a.connectionId);
  });

  it('stays closed once disconnected on purpose', async () => {
    const {connectionId} = await alpacaTradingWebSocket.connect({
      apiKey: 'disconnect-key',
      apiSecret: 'secret',
      usePaperTrading: true,
    });

    alpacaTradingWebSocket.disconnect(connectionId);
    await new Promise(resolve => setTimeout(resolve, 10));

    expect(FakeSocket.opened.map(socket => socket.closed)).toEqual([true]);
  });

  it('closes a socket that comes back after the connection was disconnected', async () => {
    const {connectionId} = await alpacaTradingWebSocket.connect({
      apiKey: 'late-key',
      apiSecret: 'secret',
      usePaperTrading: true,
    });
    FakeSocket.holdLogins = true;
    FakeSocket.opened[0]?.close();
    await vi.waitFor(() => expect(FakeSocket.opened).toHaveLength(2));

    alpacaTradingWebSocket.disconnect(connectionId);
    FakeSocket.opened[1]?.authorize();

    expect(FakeSocket.opened[1]?.closed, 'nobody is listening on it any more').toBe(true);
  });
});
