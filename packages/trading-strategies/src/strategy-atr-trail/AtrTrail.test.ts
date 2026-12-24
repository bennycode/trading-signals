import Big from 'big.js';
import {describe, expect, it, vi} from 'vitest';
import {AlpacaBrokerMock, OrderSide, OrderType, TradingPair} from '@typedtrader/exchange';
import type {Candle, PendingOrder} from '@typedtrader/exchange';
import {AccountLedger} from '../account/AccountLedger.js';
import {AccountRuntime} from '../account/AccountRuntime.js';
import {InMemoryOrderJournal} from '../account/OrderJournal.js';
import {InMemoryOwnershipStore} from '../account/OwnershipStore.js';
import {OrderRouter} from '../account/OrderRouter.js';
import {AtrTrail} from './AtrTrail.js';

const ONE_DAY = 86_400_000;
const START = Date.UTC(2026, 0, 1);
const AAA = new TradingPair('AAA', 'USD');

/** Daily bars around `close`, each with a true range of exactly 2, so the ATR settles at 2. */
function days(closes: readonly number[]): Candle[] {
  return closes.map((close, index) => {
    const openTimeInMillis = START + index * ONE_DAY;
    return {
      base: 'AAA',
      close: `${close}`,
      counter: 'USD',
      high: `${close + 1}`,
      low: `${close - 1}`,
      open: `${close}`,
      openTimeInISO: new Date(openTimeInMillis).toISOString(),
      openTimeInMillis,
      sizeInMillis: ONE_DAY,
      volume: '1000',
    };
  });
}

function createAccount(shares = '10', symbols = ['AAA/USD']) {
  const broker = new AlpacaBrokerMock({
    balances: new Map([
      ['AAA', {available: new Big(shares), hold: new Big(0)}],
      ['USD', {available: new Big(1000), hold: new Big(0)}],
    ]),
    feeRates: {[OrderType.LIMIT]: new Big(0), [OrderType.MARKET]: new Big(0)},
    tradingRules: {
      base_increment: '0.0001',
      base_max_size: '1000000',
      base_min_size: '0.0001',
      counter_increment: '0.01',
      counter_min_size: '1',
    },
  });
  const market = {
    getRecentCandles: broker.getRecentCandles.bind(broker),
    async getRecentCandlesForPairs(pairs: readonly TradingPair[], count: number, interval: number) {
      const candles = interval === ONE_DAY ? market.series.slice(-count) : market.minutesOrLastDay();
      return new Map(pairs.map((pair): [string, Candle[]] => [pair.asString('/'), candles]));
    },
    /** Today's minutes so far; without any, the latest price is the last daily close. */
    minutes: new Array<Candle>(),
    minutesOrLastDay: () => (market.minutes.length > 0 ? market.minutes : market.series.slice(-1)),
    /** The closed days the next look reads. */
    series: days(Array.from({length: 30}, () => 100)),
  };
  const ledger = new AccountLedger({broker, store: new InMemoryOwnershipStore()});
  const router = new OrderRouter({broker, journal: new InMemoryOrderJournal(), ledger});
  const runtime = new AccountRuntime({ledger, market, router});
  const trail = new AtrTrail({config: {symbols}, id: 'trail'});
  const messages: string[] = [];
  trail.onMessage = text => messages.push(text);
  const stopOf = async (): Promise<PendingOrder | undefined> => (await broker.getOpenOrders(AAA))[0];
  return {broker, ledger, market, messages, runtime, stopOf, trail};
}

describe('AtrTrail.stopPrice', () => {
  /** A last daily high of 101 and an ATR of 2. */
  const daily = days(Array.from({length: 30}, () => 100));
  const today = START + daily.length * ONE_DAY;
  const minute = (high: string, openTimeInMillis: number): Candle[] =>
    days([100]).map(candle => ({...candle, high, openTimeInMillis}));

  it('sits the multiple of average ranges below the last daily high', () => {
    expect(AtrTrail.stopPrice({atrMultiple: 3, daily, minutes: []})?.toFixed()).toBe('95');
    expect(AtrTrail.stopPrice({atrMultiple: 2, daily, minutes: []})?.toFixed()).toBe('97');
  });

  it("measures from today's high once it is above the last daily high", () => {
    const minutes = [...minute('104', today), ...minute('102', today + 60_000)];

    expect(AtrTrail.stopPrice({atrMultiple: 3, daily, minutes})?.toFixed()).toBe('98');
  });

  it('ignores minutes from before today', () => {
    const minutes = minute('150', today - 60_000);

    expect(AtrTrail.stopPrice({atrMultiple: 3, daily, minutes})?.toFixed()).toBe('95');
  });

  it('keeps a higher old stop and replaces a lower one', () => {
    const stopFrom = (oldStop: number) =>
      AtrTrail.stopPrice({atrMultiple: 3, daily, minutes: [], oldStop: new Big(oldStop)})?.toFixed();

    expect(stopFrom(96)).toBe('96');
    expect(stopFrom(94)).toBe('95');
  });

  it('measures from the price now when that is the highest, for a holding without minutes', () => {
    expect(AtrTrail.stopPrice({atrMultiple: 3, daily, minutes: [], price: '104'})?.toFixed()).toBe('98');
    expect(AtrTrail.stopPrice({atrMultiple: 3, daily, minutes: [], price: '99'})?.toFixed()).toBe('95');
  });

  it('measures the distance in percent, which needs no average range', () => {
    const stopOf = (options: {atrMultiple?: number; trailDownPct?: number}, days = daily) =>
      AtrTrail.stopPrice({...options, daily: days, minutes: []})?.toFixed();

    expect(stopOf({trailDownPct: 15}), 'the high 101 less 15%').toBe('85.85');
    expect(stopOf({trailDownPct: 15}, daily.slice(0, 5))).toBe('85.85');
    expect(stopOf({}), '3 x ATR 2 unless told otherwise').toBe('95');
  });

  it('takes the lower stop when given both distances, once the average range has settled', () => {
    const stopOf = (trailDownPct: number, days = daily) =>
      AtrTrail.stopPrice({atrMultiple: 3, daily: days, minutes: [], trailDownPct})?.toFixed();

    expect(stopOf(15)).toBe('85.85');
    expect(stopOf(1)).toBe('95');
    expect(stopOf(15, daily.slice(0, 5))).toBeUndefined();
  });

  it('has no price before the average range has settled', () => {
    expect(AtrTrail.stopPrice({atrMultiple: 3, daily: daily.slice(0, 5), minutes: []})).toBeUndefined();
    expect(AtrTrail.stopPrice({atrMultiple: 3, daily: [], minutes: []})).toBeUndefined();
  });
});

describe('AtrTrail', () => {
  it('rests a stop three average ranges below the latest daily high', async () => {
    const {runtime, stopOf, trail} = createAccount();

    await runtime.decideOnce(trail);

    const stop = await stopOf();
    expect(stop?.type).toBe(OrderType.STOP);
    expect(stop && 'stopPrice' in stop ? stop.stopPrice : undefined, 'high 101 less 3 x ATR 2').toBe('95');
    expect(stop?.size, 'guards the whole holding').toBe('10');
    expect(trail.state.stops).toEqual({'AAA/USD': '95'});
  });

  it('trails by a percentage and never lowers that stop either', async () => {
    const {broker, market, runtime} = createAccount();
    const trail = new AtrTrail({config: {symbols: ['AAA/USD'], trailDownPct: 10}, id: 'trail'});
    const at = async (closes: readonly number[]) => {
      market.series = days(closes);
      await runtime.decideOnce(trail);
      return broker.getOpenOrders(AAA);
    };

    expect(await at([100])).toMatchObject([{stopPrice: '90.9'}]);
    expect(await at([100, 109])).toMatchObject([{stopPrice: '99'}]);
    expect(await at([100, 109, 101])).toMatchObject([{stopPrice: '99'}]);
  });

  it.each([0, -5, 100])('refuses a distance of %d percent', trailDownPct => {
    expect(() => new AtrTrail({config: {symbols: ['AAA/USD'], trailDownPct}, id: 'trail'})).toThrow();
  });

  it('raises the stop behind a new high and keeps it while nothing is higher', async () => {
    const {market, runtime, stopOf, trail} = createAccount();
    await runtime.decideOnce(trail);

    market.series = days([...Array.from({length: 30}, () => 100), 110]);
    await runtime.decideOnce(trail);
    const raised = await stopOf();
    const again = await runtime.decideOnce(trail);

    expect(raised && 'stopPrice' in raised ? new Big(raised.stopPrice).gt(95) : false, 'it rose').toBe(true);
    expect(
      again[0]?.outcomes.map(outcome => outcome.status),
      'an unchanged stop is not re-placed'
    ).toEqual(['kept']);
    expect((await stopOf())?.id).toBe(raised?.id);
  });

  it('never moves the stop down when the price falls or the range widens', async () => {
    const {market, runtime, stopOf, trail} = createAccount();
    await runtime.decideOnce(trail);

    market.series = days([...Array.from({length: 30}, () => 100), 97, 96]);
    await runtime.decideOnce(trail);

    const stop = await stopOf();
    expect(stop && 'stopPrice' in stop ? stop.stopPrice : undefined).toBe('95');
  });

  it('places no stop at or above the price, since it would sell at once', async () => {
    const {market, messages, runtime, stopOf, trail} = createAccount();
    // A session that gave back more than three ranges from its own high.
    market.series = days(Array.from({length: 30}, () => 100)).map((candle, index, all) =>
      index === all.length - 1 ? {...candle, close: '94', high: '110'} : candle
    );

    await runtime.decideOnce(trail);

    expect(await stopOf()).toBeUndefined();
    expect(messages.join('\n')).toMatch(/would sell at 94 at once/);
  });

  it('forgets the stop of a holding that is gone', async () => {
    const {runtime, trail} = createAccount('0');
    const seeded = new AtrTrail({config: {symbols: ['AAA/USD']}, id: 'trail', state: {stops: {'AAA/USD': '95'}}});

    await runtime.decideOnce(seeded);
    await runtime.decideOnce(trail);

    expect(seeded.state.stops).toEqual({});
    expect(trail.state.stops).toEqual({});
  });

  it('replaces a lower stop placed by hand', async () => {
    const {broker, messages, runtime, trail} = createAccount();
    // Guards part of the holding only.
    await broker.placeStopOrder(AAA, {side: OrderSide.SELL, size: '4', stopPrice: '90'});

    await runtime.decideOnce(trail);

    const open = await broker.getOpenOrders(AAA);
    expect(open, 'one stop, for the whole holding').toMatchObject([{size: '10', stopPrice: '95'}]);
    expect(messages).toEqual(['AAA/USD: stop rests at 95.']);
  });

  it('keeps a higher stop placed by hand and trails on from it', async () => {
    const {broker, market, runtime, trail} = createAccount();
    const byHand = await broker.placeStopOrder(AAA, {side: OrderSide.SELL, size: '10', stopPrice: '98'});

    await runtime.decideOnce(trail);
    expect((await broker.getOpenOrders(AAA)).map(order => order.id)).toEqual([byHand.id]);

    market.series = days([...Array.from({length: 30}, () => 100), 110]);
    await runtime.decideOnce(trail);

    const open = await broker.getOpenOrders(AAA);
    expect(open).toHaveLength(1);
    expect(open[0]?.id, 'raised once the high allows more').not.toBe(byHand.id);
  });

  it('puts the stop placed by hand back when its replacement is refused', async () => {
    const {broker, messages, runtime, trail} = createAccount();
    await broker.placeStopOrder(AAA, {side: OrderSide.SELL, size: '10', stopPrice: '90'});
    // Replaced rather than spied on: tests run side by side, and each one that ends restores every spy.
    const place = broker.placeStopOrder.bind(broker);
    broker.placeStopOrder = async (pair, options) => {
      if (options.stopPrice === '95') {
        throw new Error('price not allowed');
      }
      return place(pair, options);
    };

    await runtime.decideOnce(trail);

    expect(messages.join('\n')).toMatch(/price not allowed \(The previous stop at 90 was put back\)/);
    expect(await broker.getOpenOrders(AAA)).toMatchObject([{size: '10', stopPrice: '90'}]);
  });

  it('takes over the stop left behind when the strategy was removed and added again', async () => {
    const {broker, runtime, trail} = createAccount();
    await runtime.decideOnce(trail);
    await runtime.remove(trail.id);

    const added = new AtrTrail({config: {atrMultiple: 2, symbols: ['AAA/USD']}, id: 'added'});
    await runtime.decideOnce(added);

    expect(await broker.getOpenOrders(AAA)).toMatchObject([{stopPrice: '97'}]);
  });

  it('leaves a limit placed by hand alone', async () => {
    const {broker, ledger, runtime, trail} = createAccount();
    const byHand = await broker.placeLimitOrder(AAA, {price: '120', side: OrderSide.SELL, size: '10'});

    await runtime.decideOnce(trail);

    expect((await broker.getOpenOrders(AAA)).map(order => order.id)).toEqual([byHand.id]);
    expect(ledger.ownerOf(AAA)).toBeUndefined();
  });

  it.each([
    {name: 'would open a short', shares: '0', side: OrderSide.SELL},
    {name: 'would buy more', shares: '10', side: OrderSide.BUY},
  ])('leaves a stop alone that $name', async ({shares, side}) => {
    const {broker, ledger, runtime, trail} = createAccount(shares);
    // The mock rests neither of these, so the order is borrowed from an account holding shares.
    const stop = await createAccount().broker.placeStopOrder(AAA, {side: OrderSide.SELL, size: '10', stopPrice: '90'});
    broker.getOpenOrders = async () => [{...stop, side}];
    const cancelled: string[] = [];
    broker.cancelOrderById = async (_pair, orderId) => void cancelled.push(orderId);

    await runtime.decideOnce(trail);

    expect(cancelled).toEqual([]);
    expect(ledger.ownerOf(AAA)).toBeUndefined();
  });

  it('leaves two stops placed by hand alone', async () => {
    const {broker, ledger, runtime, trail} = createAccount();
    await broker.placeStopOrder(AAA, {side: OrderSide.SELL, size: '5', stopPrice: '90'});
    await broker.placeStopOrder(AAA, {side: OrderSide.SELL, size: '5', stopPrice: '85'});

    await runtime.decideOnce(trail);

    expect(await broker.getOpenOrders(AAA)).toHaveLength(2);
    expect(ledger.ownerOf(AAA)).toBeUndefined();
  });

  it('leaves a holding another strategy owns alone', async () => {
    const {broker, ledger, runtime, trail} = createAccount();
    await ledger.claim(AAA, 'momentum');

    await runtime.decideOnce(trail);

    expect(await broker.getOpenOrders(AAA)).toEqual([]);
    expect(ledger.ownerOf(AAA)).toBe('momentum');
  });

  it("trails today's high from its minutes before the daily bar has closed", async () => {
    const {market, runtime, stopOf, trail} = createAccount();
    const [today] = days(Array.from({length: 31}, () => 100)).slice(-1);
    market.minutes = today ? [{...today, close: '108', high: '110', sizeInMillis: 60_000}] : [];

    await runtime.decideOnce(trail);

    const stop = await stopOf();
    expect(stop && 'stopPrice' in stop ? stop.stopPrice : undefined, "today's high 110 less 3 x ATR 2").toBe('104');
  });

  it('leaves its stop alone while a stop placed by hand rests beside it', async () => {
    const {broker, market, runtime, stopOf, trail} = createAccount();
    await runtime.decideOnce(trail);
    const own = await stopOf();
    // More shares bought by hand, with a stop of their own.
    await broker.placeMarketOrder(AAA, {side: OrderSide.BUY, size: '1', sizeInCounter: false});
    const [day] = market.series.slice(-1);
    if (day) {
      broker.processCandle(day);
    }
    await broker.placeStopOrder(AAA, {side: OrderSide.SELL, size: '1', stopPrice: '80'});

    market.series = days([...Array.from({length: 30}, () => 100), 110]);
    await runtime.decideOnce(trail);

    const open = await broker.getOpenOrders(AAA);
    expect(
      open.map(order => order.id),
      'a raise would need the shares the hand stop holds'
    ).toContain(own?.id);
    expect(open).toHaveLength(2);
  });

  it('still guards the other holdings when one instrument cannot be read', async () => {
    const {broker, runtime, stopOf, trail} = createAccount('10', ['BBB/USD', 'AAA/USD']);
    const read = broker.getOpenOrders.bind(broker);
    vi.spyOn(broker, 'getOpenOrders').mockImplementation(async pair =>
      pair.base === 'BBB' ? Promise.reject(new Error('BBB did not answer')) : read(pair)
    );

    await runtime.decideOnce(trail);

    expect((await stopOf())?.type).toBe(OrderType.STOP);
  });

  describe('a holding in euros with daily bars only', () => {
    /** The account of the other tests, holding the fund instead, which the broker prices. */
    function createEuroAccount(price: string, currency = 'EUR') {
      const account = createAccount('10', ['AAA/EUR']);
      const {broker, market} = account;
      const list = broker.listBalances.bind(broker);
      const quote = {amount: price, currency};
      broker.listBalances = async () =>
        (await list()).map(balance => (balance.currency === 'AAA' ? {...balance, price: quote} : balance));
      const readAll = market.getRecentCandlesForPairs;
      market.getRecentCandlesForPairs = async (pairs, count, interval) =>
        interval === ONE_DAY ? readAll(pairs, count, interval) : new Map();
      const stops = async () => broker.getOpenOrders(new TradingPair('AAA', 'EUR'));
      return {...account, quote, stops};
    }

    it('gets a stop from the price the broker reports, and has it raised', async () => {
      const {messages, quote, runtime, stops, trail} = createEuroAccount('100');

      await runtime.decideOnce(trail);
      expect(await stops()).toMatchObject([{size: '10', stopPrice: '95'}]);

      quote.amount = '104';
      await runtime.decideOnce(trail);
      expect(await stops(), 'the price now 104 less 3 x ATR 2').toMatchObject([{size: '10', stopPrice: '98'}]);
      expect(trail.state.stops, 'kept apart from a US listing called AAA').toEqual({'AAA/EUR': '98'});
      expect(messages).toEqual(['AAA/EUR: stop rests at 95.', 'AAA/EUR: stop rests at 98.']);
    });

    it('gets no stop above what it trades at today, though the last close was higher', async () => {
      const {runtime, stops, trail} = createEuroAccount('94');

      await runtime.decideOnce(trail);

      expect(await stops()).toEqual([]);
    });

    it('is not mistaken for a US holding of the same name', async () => {
      const {messages, runtime, stops, trail} = createEuroAccount('100', 'USD');

      await runtime.decideOnce(trail);
      await runtime.decideOnce(trail);

      expect(await stops()).toEqual([]);
      expect(messages, 'said once').toEqual([
        'AAA/EUR: no such holding on this account, so there is nothing to guard.',
      ]);
    });
  });

  it.each(['NET', 'EUNL/', '/EUR', 'EUNL/eur', 'EUNL/EUR/USD', 'EUNL EUR', ''])(
    'refuses the holding name "%s"',
    symbol => {
      expect(() => new AtrTrail({config: {symbols: [symbol]}, id: 'trail'})).toThrow(/with its currency/);
    }
  );

  it('refuses a symbol named twice, which would name its instrument twice in one decision', () => {
    expect(() => new AtrTrail({config: {symbols: ['AAA/USD', 'AAA/USD']}, id: 'trail'})).toThrow(/once/);
  });

  it('keeps a stop raised just before a restart, though its trigger was never saved', async () => {
    const {market, runtime, stopOf} = createAccount();
    const [today] = days(Array.from({length: 31}, () => 100)).slice(-1);
    const minute = (price: string) => (today ? [{...today, close: price, high: price, sizeInMillis: 60_000}] : []);
    market.minutes = minute('110');
    await runtime.decideOnce(new AtrTrail({config: {symbols: ['AAA/USD']}, id: 'trail'}));
    const raised = await stopOf();

    market.minutes = minute('106');
    const restarted = await runtime.decideOnce(new AtrTrail({config: {symbols: ['AAA/USD']}, id: 'trail'}));

    expect(raised && 'stopPrice' in raised ? raised.stopPrice : undefined).toBe('104');
    expect(
      restarted[0]?.outcomes.map(outcome => outcome.status),
      'not lowered to 106 less 3 x ATR 2'
    ).toEqual(['kept']);
  });

  it('claims nothing more once stopped while it was taking its instruments', async () => {
    const {broker, ledger, runtime, trail} = createAccount('10', ['BBB/USD', 'AAA/USD']);
    const read = broker.getOpenOrders.bind(broker);
    let stop = () => {};
    const reads = vi.spyOn(broker, 'getOpenOrders').mockImplementation(async pair => {
      stop();
      return read(pair);
    });

    stop = runtime.add(trail);
    await vi.waitFor(() => expect(reads).toHaveBeenCalled());
    await runtime.settled('trail');

    expect(ledger.ownerOf(AAA)).toBeUndefined();
  });
});
