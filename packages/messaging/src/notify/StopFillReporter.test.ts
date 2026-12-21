import {EventEmitter} from 'node:events';
import {describe, expect, it, vi} from 'vitest';
import {OrderPosition, OrderSide, OrderType, TradingPair, type Fill} from '@typedtrader/exchange';
import type {AccountAttributes} from '../database/models/Account.js';
import type {logger} from '../logger.js';
import type {Notifier, StopNews, TradeEvent} from './Notifier.js';
import {StopFillReporter} from './StopFillReporter.js';

vi.mock(import('../logger.js'), () => ({
  logger: {debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn()} as unknown as typeof logger,
}));

function account(id: number, apiKey = `key-${id}`): AccountAttributes {
  return {
    apiKey,
    apiSecret: 's',
    brokerAccountId: null,
    createdAt: null,
    exchange: 'Trading212',
    id,
    isPaper: false,
    marketDataAccountId: 1,
    name: `account ${id}`,
    updatedAt: null,
    userId: 'telegram:42',
  };
}

const fill = (overrides: Partial<Fill> = {}): Fill => ({
  created_at: '2026-12-07T15:00:00Z',
  fee: '0',
  feeAsset: 'EUR',
  order_id: '7',
  orderType: OrderType.STOP,
  pair: new TradingPair('NET', 'USD'),
  position: OrderPosition.LONG,
  price: '338.10',
  realised: {amount: '-412.30', costBasis: '5090.12', currency: 'EUR'},
  side: OrderSide.SELL,
  size: '37.29086502',
  ...overrides,
});

/** A broker whose fills the test emits, under the topic it handed out. */
class FakeBroker extends EventEmitter {
  readonly topic = 'fills';
  watchOrders = vi.fn(async () => this.topic);
  unwatchOrders = vi.fn();
  hear(heard: Fill) {
    this.emit(this.topic, heard);
  }
}

function setup(accounts: AccountAttributes[]) {
  const events: TradeEvent[] = [];
  const notifier: Notifier = {notify: async event => void events.push(event)};
  const brokers = new Map<number, FakeBroker>();
  const reporter = new StopFillReporter([notifier], {
    accounts: () => accounts,
    brokerOf: target => {
      const broker = new FakeBroker();
      brokers.set(target.id, broker);
      return broker;
    },
  });
  return {accounts, brokers, events, reporter};
}

describe('StopFillReporter', () => {
  it('tells nobody of a fill on an account removed since the last sync', async () => {
    const {accounts, brokers, events, reporter} = setup([account(3), account(4)]);
    await reporter.sync();

    accounts.splice(0, 1);
    brokers.get(3)?.hear(fill());
    await new Promise(resolve => setImmediate(resolve));

    expect(events, "the removed account's trades must not reach its former channels").toHaveLength(0);
  });

  it('keeps watching when the accounts cannot be read as a fill comes in', async () => {
    const accounts = [account(3)];
    const notify = vi.fn<Notifier['notify']>();
    let readable = true;
    const broker = new FakeBroker();
    const reporter = new StopFillReporter([{notify}], {
      accounts: () => {
        if (!readable) {
          throw new Error('database is locked');
        }
        return accounts;
      },
      brokerOf: () => broker,
    });
    await reporter.sync();

    readable = false;
    broker.hear(fill());
    await new Promise(resolve => setImmediate(resolve));

    expect(notify, 'a failed read skips the report instead of ending the process').not.toHaveBeenCalled();
  });

  it('reports a sell stop that filled, with what it realised, whoever placed it', async () => {
    const {brokers, events, reporter} = setup([account(3)]);
    await reporter.sync();

    brokers.get(3)?.hear(fill());
    await vi.waitFor(() => expect(events).toHaveLength(1));

    expect(events[0]).toMatchObject({
      accountId: 3,
      accountName: 'account 3',
      kind: 'stopFilled',
      userId: 'telegram:42',
    });
    expect(events[0]?.fill.realised?.amount).toBe('-412.30');
  });

  it.each([
    ['a buy', {side: OrderSide.BUY}],
    ['a market sale', {orderType: OrderType.MARKET}],
    ['a fill whose order type the broker does not say', {orderType: undefined}],
  ])('stays quiet about %s', async (_case, overrides) => {
    const {brokers, events, reporter} = setup([account(3)]);
    await reporter.sync();

    brokers.get(3)?.hear(fill(overrides));
    await new Promise(resolve => setTimeout(resolve, 0));

    expect(events).toEqual([]);
  });

  it('reports a stop-limit that filled as well', async () => {
    const {brokers, events, reporter} = setup([account(3)]);
    await reporter.sync();

    brokers.get(3)?.hear(fill({orderType: OrderType.STOP_LIMIT}));

    await vi.waitFor(() => expect(events).toHaveLength(1));
  });

  it('follows an account added since, and lets go of one removed or given new keys', async () => {
    const {accounts, brokers, reporter} = setup([account(3), account(4)]);
    await reporter.sync();
    const removed = brokers.get(3);
    const rekeyed = brokers.get(4);

    accounts.splice(0, accounts.length, {...account(4), apiSecret: 'new secret'}, account(5));
    await reporter.sync();

    expect(removed?.unwatchOrders).toHaveBeenCalledWith('fills');
    expect(rekeyed?.unwatchOrders, 'a new secret alone is new keys too').toHaveBeenCalled();
    expect(brokers.get(4), 'watched again under the new keys').not.toBe(rekeyed);
    expect(brokers.get(5)?.watchOrders).toHaveBeenCalledOnce();
  });

  it('detaches only the removed account immediately, before the next sync', async () => {
    const {brokers, events, reporter} = setup([account(3), account(4)]);
    await reporter.sync();
    const removed = brokers.get(3);
    const other = brokers.get(4);

    reporter.stopForAccount(3);
    reporter.stopForAccount(3);
    removed?.hear(fill());
    other?.hear(fill());

    expect(removed?.unwatchOrders).toHaveBeenCalledOnce();
    expect(removed?.eventNames()).toEqual([]);
    expect(other?.unwatchOrders).not.toHaveBeenCalled();
    await vi.waitFor(() =>
      expect(events, 'the account that stayed still reports its fill, once the news lookup resolves').toMatchObject([
        {accountId: 4},
      ])
    );
  });

  it.each(['removed', 'stopped'])('releases a subscription that starts after the account was %s', async reason => {
    const accounts = [account(3)];
    const slow = new FakeBroker();
    const started = Promise.withResolvers<string>();
    slow.watchOrders.mockReturnValue(started.promise);
    const reporter = new StopFillReporter([], {accounts: () => accounts, brokerOf: () => slow});

    const syncing = reporter.sync();
    if (reason === 'removed') {
      accounts.pop();
    } else {
      reporter.stopForAccount(3);
    }
    started.resolve('fills');
    await syncing;

    expect(slow.unwatchOrders).toHaveBeenCalledWith('fills');
    expect(slow.eventNames()).toEqual([]);
  });

  it('watches each account once however often it syncs', async () => {
    const {brokers, reporter} = setup([account(3)]);
    await reporter.sync();
    const first = brokers.get(3);

    await reporter.sync();

    expect(brokers.get(3)).toBe(first);
    expect(first?.watchOrders).toHaveBeenCalledOnce();
  });

  it('still tells the other channels when one of them fails', async () => {
    const told: string[] = [];
    const reporter = new StopFillReporter(
      [
        {notify: async () => Promise.reject(new Error('mail server down'))},
        {notify: async () => void told.push('chat')},
      ],
      {accounts: () => [account(3)], brokerOf: () => broker}
    );
    const broker = new FakeBroker();
    await reporter.sync();

    broker.hear(fill());

    await vi.waitFor(() => expect(told).toEqual(['chat']));
  });

  it('lets go of a watch that finished starting after its account got new keys, and starts one under them', async () => {
    const accounts = [account(3)];
    const slow = new FakeBroker();
    const started = Promise.withResolvers<string>();
    slow.watchOrders.mockReturnValue(started.promise);
    const fresh = new FakeBroker();
    const reporter = new StopFillReporter([], {
      accounts: () => accounts,
      brokerOf: target => (target.apiSecret === 's' ? slow : fresh),
    });

    const first = reporter.sync();
    accounts.splice(0, 1, {...account(3), apiSecret: 'new secret'});
    await reporter.sync();
    started.resolve('fills');
    await first;

    expect(fresh.watchOrders, 'not held up by the start under the old keys').toHaveBeenCalledOnce();
    expect(slow.unwatchOrders, 'the old watch is left as soon as it is up').toHaveBeenCalledWith('fills');
  });

  it('lets go of a watch that finished starting after the reporter stopped', async () => {
    const slow = new FakeBroker();
    const started = Promise.withResolvers<string>();
    slow.watchOrders.mockReturnValue(started.promise);
    const reporter = new StopFillReporter([], {accounts: () => [account(3)], brokerOf: () => slow});

    const syncing = reporter.sync();
    reporter.stop();
    started.resolve('fills');
    await syncing;

    expect(slow.unwatchOrders).toHaveBeenCalledWith('fills');
  });

  it('does not watch an IBKR account, whose fills do not say which order type filled', async () => {
    const {brokers, reporter} = setup([{...account(3), exchange: 'InteractiveBrokers'}]);

    await reporter.sync();

    expect(brokers.has(3), 'it would start its gateway for nothing').toBe(false);
  });

  it('does not let an account that does not answer hold up the others, or start it twice', async () => {
    const hanging = new FakeBroker();
    hanging.watchOrders.mockReturnValue(new Promise(() => {}));
    const others: number[] = [];
    const reporter = new StopFillReporter([], {
      accounts: () => [account(3), account(4)],
      brokerOf: target => {
        if (target.id === 3) {
          return hanging;
        }
        others.push(target.id);
        return new FakeBroker();
      },
    });

    void reporter.sync();
    void reporter.sync();
    await vi.waitFor(() => expect(others).toEqual([4]));

    expect(hanging.watchOrders, 'asked once while still starting').toHaveBeenCalledOnce();
  });

  it('keeps watching the other accounts when one cannot be watched', async () => {
    const watched: number[] = [];
    const reporter = new StopFillReporter([], {
      accounts: () => [account(3), account(4)],
      brokerOf: target => {
        if (target.id === 3) {
          throw new Error('no market-data account');
        }
        watched.push(target.id);
        return new FakeBroker();
      },
    });

    await reporter.sync();

    expect(watched).toEqual([4]);
  });

  it('attaches recent headlines to a stop fill, and does not look up news for a plain fill', async () => {
    const events: TradeEvent[] = [];
    const broker = new FakeBroker();
    const news: StopNews = {
      articles: [
        {
          createdAt: '2026-12-07T14:00:00Z',
          headline: 'Cloudflare Announces Partner Award',
          source: 'benzinga',
          url: 'https://example.com/award',
        },
      ],
      kind: 'found',
      lookbackDays: 3,
    };
    const newsOf = vi.fn<() => Promise<StopNews>>().mockResolvedValue(news);
    const reporter = new StopFillReporter([{notify: async event => void events.push(event)}], {
      accounts: () => [account(3)],
      brokerOf: () => broker,
      newsOf,
    });
    await reporter.sync();

    broker.hear(fill({orderType: OrderType.MARKET}));
    broker.hear(fill({orderType: OrderType.LIMIT}));
    await new Promise(resolve => setImmediate(resolve));
    expect(newsOf, 'plain fills must not trigger news lookups').not.toHaveBeenCalled();

    broker.hear(fill({orderType: OrderType.STOP}));
    await vi.waitFor(() => expect(events).toHaveLength(1));

    expect(newsOf).toHaveBeenCalledOnce();
    expect(events[0]?.news).toEqual(news);
  });

  it('carries an explicit empty news result and still notifies when the news lookup throws', async () => {
    const events: TradeEvent[] = [];
    const broker = new FakeBroker();
    const newsOf = vi
      .fn<() => Promise<StopNews>>()
      .mockResolvedValueOnce({kind: 'empty', lookbackDays: 3})
      .mockRejectedValueOnce(new Error('alpaca timeout'));
    const reporter = new StopFillReporter([{notify: async event => void events.push(event)}], {
      accounts: () => [account(3)],
      brokerOf: () => broker,
      newsOf,
    });
    await reporter.sync();

    broker.hear(fill({order_id: '7'}));
    broker.hear(fill({order_id: '8'}));
    await vi.waitFor(() => expect(events).toHaveLength(2));

    expect(events[0]?.news).toEqual({kind: 'empty', lookbackDays: 3});
    expect(events[1]?.news, 'a failed lookup still delivers the stop fill alert').toEqual({kind: 'unavailable'});
  });

  it('marks a non-US stop fill as unsupportedVenue', async () => {
    const {brokers, events, reporter} = setup([account(3)]);
    await reporter.sync();

    brokers.get(3)?.hear(fill({pair: new TradingPair('SAP', 'EUR')}));
    await vi.waitFor(() => expect(events).toHaveLength(1));

    expect(events[0]?.news).toEqual({kind: 'unsupportedVenue'});
  });
});
