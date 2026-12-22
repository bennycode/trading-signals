import Big from 'big.js';
import {describe, expect, it} from 'vitest';
import {AlpacaBrokerMock, AmbiguousOrderError, OrderSide, OrderType, TradingPair} from '@typedtrader/exchange';
import type {Candle, LimitOrderOptions, PendingLimitOrder, PendingStopOrder} from '@typedtrader/exchange';
import {AllAvailableAmount} from '../trader/TradingSessionTypes.js';
import type {OrderAdvice} from '../trader/TradingSessionTypes.js';
import {AccountLedger, InstrumentOwnedError} from './AccountLedger.js';
import {InMemoryOrderJournal} from './OrderJournal.js';
import {InMemoryOwnershipStore} from './OwnershipStore.js';
import {OrderRouter} from './OrderRouter.js';

const aapl = new TradingPair('AAPL', 'USD');
const msft = new TradingPair('MSFT', 'USD');

function candle(pair: TradingPair, price: string, minute = 0): Candle {
  const openTimeInMillis = Date.UTC(2026, 0, 5, 15, minute);
  return {
    base: pair.base,
    close: price,
    counter: pair.counter,
    high: price,
    low: price,
    open: price,
    openTimeInISO: new Date(openTimeInMillis).toISOString(),
    openTimeInMillis,
    sizeInMillis: 60_000,
    volume: '1000',
  };
}

/** A lost answer: the order reaches the broker (or not), and the call reports a timeout either way. */
const timeout = Object.assign(new Error('socket hang up'), {status: 0});

class TestBroker extends AlpacaBrokerMock {
  clientIds = true;
  /** `landed`: the order is placed and the answer lost. `lost`: the request never arrives. */
  failNextLimit: 'landed' | 'lost' | 'throttled' | undefined;
  /** Errors the next stop placements end in, one each. */
  failStops: Error[] = [];
  /** A venue that acknowledges cancels before it carries them out. */
  slowCancels = false;

  override async cancelOrderById(pair: TradingPair, orderId: string): Promise<void> {
    if (!this.slowCancels) {
      await super.cancelOrderById(pair, orderId);
    }
  }

  override get supportsClientOrderIds(): boolean {
    return this.clientIds;
  }

  override async placeStopOrder(...args: Parameters<AlpacaBrokerMock['placeStopOrder']>): Promise<PendingStopOrder> {
    const failure = this.failStops.shift();
    if (failure) {
      throw failure;
    }
    return super.placeStopOrder(...args);
  }

  override async placeLimitOrder(
    pair: TradingPair,
    options: Omit<LimitOrderOptions, 'type' | 'sizeInCounter'>
  ): Promise<PendingLimitOrder> {
    const failure = this.failNextLimit;
    this.failNextLimit = undefined;
    if (failure === 'throttled') {
      throw Object.assign(new Error('rate limit'), {status: 429});
    }
    if (failure === 'lost') {
      throw timeout;
    }
    const placed = await super.placeLimitOrder(pair, options);
    if (failure === 'landed') {
      throw new AmbiguousOrderError({
        cause: timeout,
        clientOrderId: options.clientOrderId,
        operation: `limit buy for ${pair.base}`,
      });
    }
    return placed;
  }
}

function createAccount(cash = '10000', shares = '0') {
  const broker = new TestBroker({
    balances: new Map([
      ['AAPL', {available: new Big(shares), hold: new Big(0)}],
      ['USD', {available: new Big(cash), hold: new Big(0)}],
    ]),
    feeRates: {[OrderType.LIMIT]: new Big(0), [OrderType.MARKET]: new Big(0)},
    tradingRules: {
      base_increment: '1',
      base_max_size: '1000000',
      base_min_size: '1',
      counter_increment: '0.01',
      counter_min_size: '1',
    },
  });
  broker.processCandle(candle(aapl, '100'));
  broker.processCandle(candle(msft, '100'));
  const ledger = new AccountLedger({broker, store: new InMemoryOwnershipStore()});
  const journal = new InMemoryOrderJournal();
  const clock = {now: Date.UTC(2026, 0, 5, 15)};
  return {broker, clock, journal, ledger, router: new OrderRouter({broker, journal, ledger, now: () => clock.now})};
}

const limitBuy = (price: string, amount = '10'): OrderAdvice => ({
  amount,
  amountIn: 'base',
  price,
  side: OrderSide.BUY,
  type: OrderType.LIMIT,
});

const stopSell = (stopPrice: string): OrderAdvice => ({
  amount: AllAvailableAmount,
  amountIn: 'base',
  side: OrderSide.SELL,
  stopPrice,
  type: OrderType.STOP,
});

describe('OrderRouter', () => {
  it('places what a slot asks for, and nothing more when asked again', async () => {
    const {broker, router} = createAccount();

    const first = await router.route('scalp', aapl, [{advice: limitBuy('90'), slot: 'entry'}]);
    const again = await router.route('scalp', aapl, [{advice: limitBuy('90'), slot: 'entry'}]);

    expect(first.map(outcome => outcome.status)).toEqual(['placed']);
    expect(
      again.map(outcome => outcome.status),
      'saying the same thing twice places nothing twice'
    ).toEqual(['kept']);
    expect(await broker.getOpenOrders(aapl)).toHaveLength(1);
  });

  it('replaces a slot whose order changed, and cancels a slot no longer wanted', async () => {
    const {broker, router} = createAccount();
    await router.route('scalp', aapl, [
      {advice: limitBuy('90'), slot: 'entry'},
      {advice: limitBuy('80'), slot: 'dip'},
    ]);

    const outcomes = await router.route('scalp', aapl, [{advice: limitBuy('95'), slot: 'entry'}]);

    expect(outcomes.map(outcome => `${outcome.slot} ${outcome.status}`)).toEqual(['dip cancelled', 'entry placed']);
    const open = await broker.getOpenOrders(aapl);
    expect(open.map(order => ('price' in order ? order.price : undefined))).toEqual(['95']);
  });

  describe('when the replacement of a stop fails', () => {
    const rejection = new Error('invalid stop price');

    /** Ten shares with a stop at 80 under them, whose move to 90 ends in the given errors. */
    async function moveStop(...failures: Error[]) {
      const account = createAccount('10000', '10');
      const {broker, ledger, router} = account;
      await ledger.start();
      await ledger.withInstrument(aapl, turn => turn.claim('trail'));
      await router.route('trail', aapl, [{advice: stopSell('80'), slot: 'stop'}]);
      broker.failStops = failures;
      const [outcome] = await router.route('trail', aapl, [{advice: stopSell('90'), slot: 'stop'}]);
      const reason = outcome && 'reason' in outcome ? outcome.reason : undefined;
      return {...account, open: await broker.getOpenOrders(aapl), reason, status: outcome?.status};
    }

    it('puts the previous stop back, so the holding stays protected', async () => {
      const {open, reason, status} = await moveStop(rejection);

      expect(open).toMatchObject([{size: '10', stopPrice: '80', type: OrderType.STOP}]);
      expect(status, 'the move itself still failed').toBe('refused');
      expect(reason?.message).toBe('invalid stop price (The previous stop at 80 was put back)');
      expect(reason?.cause).toBe(rejection);
    });

    it('moves the stop it put back on the next decision', async () => {
      const {broker, router} = await moveStop(rejection);

      const outcomes = await router.route('trail', aapl, [{advice: stopSell('90'), slot: 'stop'}]);

      expect(outcomes.map(outcome => outcome.status)).toEqual(['placed']);
      expect(await broker.getOpenOrders(aapl)).toMatchObject([{stopPrice: '90'}]);
    });

    it('says so when the previous stop cannot be put back either', async () => {
      const {open, reason} = await moveStop(rejection, new Error('trading suspended'));

      expect(open).toEqual([]);
      expect(reason?.message).toBe(
        'invalid stop price (The previous stop at 80 could not be put back: trading suspended)'
      );
    });

    it('puts nothing back while the replacement may still have landed', async () => {
      const {open, status} = await moveStop(timeout);

      expect(open, 'a second stop could sell the holding twice').toEqual([]);
      expect(status).toBe('waiting');
    });

    it('places nothing else on the instrument when the answer to putting it back was lost', async () => {
      const {broker, router} = await moveStop();
      broker.failStops = [rejection, timeout];

      const outcomes = await router.route('trail', aapl, [
        {advice: stopSell('95'), slot: 'stop'},
        {advice: limitBuy('70'), slot: 'dip'},
      ]);

      expect(outcomes.map(outcome => `${outcome.slot} ${outcome.status}`)).toEqual(['stop refused', 'dip waiting']);
      expect(await broker.getOpenOrders(aapl)).toEqual([]);
    });
  });

  it('does not put back an entry order whose replacement failed', async () => {
    const {broker, router} = createAccount();
    await router.route('scalp', aapl, [{advice: limitBuy('90'), slot: 'entry'}]);
    broker.failNextLimit = 'throttled';

    await router.route('scalp', aapl, [{advice: limitBuy('95'), slot: 'entry'}]);

    expect(await broker.getOpenOrders(aapl)).toEqual([]);
  });

  it('places no replacement until the order it replaces has left the book', async () => {
    const {broker, router} = createAccount();
    await router.route('scalp', aapl, [{advice: limitBuy('90'), slot: 'entry'}]);
    broker.slowCancels = true;

    const pending = await router.route('scalp', aapl, [{advice: limitBuy('95'), slot: 'entry'}]);
    broker.slowCancels = false;
    const resent = await router.route('scalp', aapl, [{advice: limitBuy('95'), slot: 'entry'}]);
    const replaced = await router.route('scalp', aapl, [{advice: limitBuy('95'), slot: 'entry'}]);

    expect(
      pending.map(outcome => outcome.status),
      'the old one could still fill beside a new one'
    ).toEqual(['waiting']);
    expect(
      resent.map(outcome => outcome.status),
      'the cancel is sent again and seen to land next time'
    ).toEqual(['waiting']);
    expect(replaced.map(outcome => outcome.status)).toEqual(['placed']);
    const open = await broker.getOpenOrders(aapl);
    expect(open.map(order => ('price' in order ? order.price : undefined))).toEqual(['95']);
  });

  it('places nothing on a decision made before a dropped slot filled, whatever the new slot is called', async () => {
    const {broker, router} = createAccount();
    await router.route('scalp', aapl, [{advice: limitBuy('100'), slot: 'entry'}]);
    // Filled at the broker after the strategy decided to rename the slot, before the cancel landed.
    broker.slowCancels = true;
    broker.processCandle(candle(aapl, '100', 1));
    broker.slowCancels = false;

    const renamed = await router.route('scalp', aapl, [{advice: limitBuy('100'), slot: 'new-entry'}]);

    expect(renamed.find(outcome => outcome.slot === 'new-entry')?.status, 'it would buy a second time').toBe('waiting');
    expect(await broker.getOpenOrders(aapl)).toEqual([]);
  });

  it('refuses an instrument another strategy owns', async () => {
    const {router} = createAccount();
    await router.route('momentum', aapl, [{advice: limitBuy('90'), slot: 'entry'}]);

    await expect(router.route('scalp', aapl, [{advice: limitBuy('91'), slot: 'entry'}])).rejects.toThrow(
      InstrumentOwnedError
    );
  });

  it('defers a rate-limited placement to the next decision without keeping it in the journal', async () => {
    const {broker, journal, router} = createAccount();
    broker.failNextLimit = 'throttled';
    const desired = [{advice: limitBuy('90'), slot: 'entry'}];

    const throttled = await router.route('scalp', aapl, desired);

    expect(throttled[0]?.status).toBe('waiting');
    expect(await journal.all()).toHaveLength(0);
    expect((await router.route('scalp', aapl, desired))[0]?.status).toBe('placed');
  });

  it('finds an order whose answer was lost, rather than placing it again', async () => {
    const {broker, router} = createAccount();
    broker.failNextLimit = 'landed';

    const lost = await router.route('scalp', aapl, [{advice: limitBuy('90'), slot: 'entry'}]);
    const found = await router.route('scalp', aapl, [{advice: limitBuy('90'), slot: 'entry'}]);

    expect(
      lost.map(outcome => outcome.status),
      'it may or may not have arrived'
    ).toEqual(['waiting']);
    expect(
      found.map(outcome => outcome.status),
      'found by the id it was sent under'
    ).toEqual(['kept']);
    expect(await broker.getOpenOrders(aapl), 'one order, not two').toHaveLength(1);
  });

  it('does not send again an order whose answer was lost and which has since filled', async () => {
    const {broker, router} = createAccount();
    broker.failNextLimit = 'landed';
    await router.route('scalp', aapl, [{advice: limitBuy('90'), slot: 'entry'}]);
    broker.processCandle(candle(aapl, '90', 1));

    const outcomes = await router.route('scalp', aapl, [{advice: limitBuy('90'), slot: 'entry'}]);

    expect(
      outcomes.map(outcome => outcome.status),
      'the broker says it filled, so the decision is stale'
    ).toEqual(['waiting']);
    expect(await broker.getOpenOrders(aapl), 'no second buy').toEqual([]);
  });

  it('sends an order that never arrived again, under the id it was first sent with', async () => {
    const {broker, journal, router} = createAccount();
    broker.failNextLimit = 'lost';
    await router.route('scalp', aapl, [{advice: limitBuy('90'), slot: 'entry'}]);
    const [sent] = await journal.entries('AAPL/USD');

    const resent = await router.route('scalp', aapl, [{advice: limitBuy('90'), slot: 'entry'}]);

    expect(resent.map(outcome => outcome.status)).toEqual(['placed']);
    expect((await broker.getOpenOrders(aapl))[0]?.clientOrderId).toBe(sent?.clientOrderId);
  });

  describe('on a broker without client order ids', () => {
    it('takes the order no slot accounts for as the one whose answer was lost', async () => {
      const {broker, router} = createAccount();
      broker.clientIds = false;
      broker.failNextLimit = 'landed';

      await router.route('scalp', aapl, [{advice: limitBuy('90'), slot: 'entry'}]);
      const found = await router.route('scalp', aapl, [{advice: limitBuy('90'), slot: 'entry'}]);

      expect(
        found.map(outcome => outcome.status),
        'the instrument has one owner, so it can only be this one'
      ).toEqual(['kept']);
      expect(await broker.getOpenOrders(aapl)).toHaveLength(1);
    });

    it('holds the instrument while a lost order may still turn up, then lets the strategy decide again', async () => {
      const {broker, clock, router} = createAccount();
      broker.clientIds = false;
      broker.failNextLimit = 'lost';
      await router.route('scalp', aapl, [{advice: limitBuy('90'), slot: 'entry'}]);

      const unsure = await router.route('scalp', aapl, [{advice: limitBuy('90'), slot: 'entry'}]);
      clock.now += 6 * 60_000;
      const stale = await router.route('scalp', aapl, [{advice: limitBuy('90'), slot: 'entry'}]);
      const decided = await router.route('scalp', aapl, [{advice: limitBuy('90'), slot: 'entry'}]);

      expect(
        unsure.map(outcome => outcome.status),
        'it could still be on its way'
      ).toEqual(['waiting']);
      expect(
        stale.map(outcome => outcome.status),
        'never arrived and already filled look the same, and resending a filled buy buys twice'
      ).toEqual(['waiting']);
      expect(decided.map(outcome => outcome.status)).toEqual(['placed']);
    });
  });

  it('waits rather than act on a decision made before its slot filled', async () => {
    const {broker, router} = createAccount();
    await router.route('scalp', aapl, [{advice: limitBuy('100'), slot: 'entry'}]);
    broker.processCandle(candle(aapl, '100', 1));

    const outcomes = await router.route('scalp', aapl, [{advice: limitBuy('100'), slot: 'entry'}]);

    expect(
      outcomes.map(outcome => outcome.status),
      'buying again on the old decision would buy twice'
    ).toEqual(['waiting']);
  });

  it('forgets a removed strategy, except a placement whose answer never came', async () => {
    const {journal, ledger, router} = createAccount();
    await router.route('scalp', aapl, [{advice: limitBuy('90'), slot: 'entry'}]);
    await ledger.claim(msft, 'scalp');
    await journal.write({
      clientOrderId: 'lost',
      instrument: 'MSFT/USD',
      slot: 'entry',
      status: 'placing',
      strategyId: 'scalp',
      writtenAt: 0,
    });

    await router.forget('scalp');

    expect(ledger.ownerOf(aapl), 'an instrument with nothing unresolved is let go').toBeUndefined();
    expect(ledger.ownerOf(msft), 'an order that may still land keeps its instrument owned').toBe('scalp');
    expect((await journal.all()).map(entry => entry.clientOrderId)).toEqual(['lost']);
  });

  it('does not take over an instrument with orders no strategy placed', async () => {
    const {broker, ledger, router} = createAccount();
    await broker.placeLimitOrder(aapl, {price: '95', side: OrderSide.BUY, size: '1'});

    const outcomes = await router.route('scalp', aapl, [{advice: limitBuy('100'), slot: 'entry'}]);

    expect(outcomes.map(outcome => outcome.status)).toEqual(['waiting']);
    expect(ledger.ownerOf(aapl), 'the manual order keeps it out of every strategy').toBeUndefined();
  });

  it('does not take over an instrument someone holds by hand', async () => {
    const {broker, ledger, router} = createAccount();
    await broker.placeMarketOrder(aapl, {side: OrderSide.BUY, size: '1', sizeInCounter: false});
    broker.processCandle(candle(aapl, '100', 1));

    const outcomes = await router.route('scalp', aapl, [{advice: limitBuy('90'), slot: 'entry'}]);

    expect(outcomes.map(outcome => outcome.status)).toEqual(['waiting']);
    expect(ledger.ownerOf(aapl), 'its floor would sell their shares too').toBeUndefined();
  });

  it('acts on a decision made from a reading that already showed the fill', async () => {
    const {broker, ledger, router} = createAccount();
    await router.route('scalp', aapl, [{advice: limitBuy('100'), slot: 'entry'}]);
    broker.processCandle(candle(aapl, '100', 1));
    ledger.follow(aapl);
    const decidedOn = await ledger.read();

    const outcomes = await router.route('scalp', aapl, [{advice: limitBuy('100'), slot: 'entry'}], {decidedOn});

    expect(
      outcomes.map(outcome => outcome.status),
      'the strategy saw the fill and still wants this'
    ).toEqual(['placed']);
  });

  it('sends no buy that needs more cash than is free', async () => {
    const {broker, router} = createAccount('1000');

    const outcomes = await router.route('scalp', aapl, [{advice: limitBuy('100', '20'), slot: 'entry'}]);

    expect(
      outcomes.map(outcome => outcome.status),
      '2000 at a price of 100 is more than the 1000 there is'
    ).toEqual(['waiting']);
    expect(await broker.getOpenOrders(aapl), 'a margin account would have accepted it').toEqual([]);
  });

  it('refuses a market buy sized in shares, whose cost nothing can hold', async () => {
    const {broker, router} = createAccount('1000');
    const marketBuy: OrderAdvice = {amount: '5', amountIn: 'base', side: OrderSide.BUY, type: OrderType.MARKET};

    const outcomes = await router.route('momentum', aapl, [{advice: marketBuy, slot: 'entry'}]);

    expect(
      outcomes.map(outcome => outcome.status),
      'size it in cash or give it a limit instead'
    ).toEqual(['refused']);
    expect(await broker.getOpenOrders(aapl)).toEqual([]);
  });

  it('places a market buy sized in shares that names the price its cost is held at', async () => {
    const {router} = createAccount('1000');
    const shares = (expectedPrice: string): OrderAdvice => ({
      amount: '5',
      amountIn: 'base',
      expectedPrice,
      side: OrderSide.BUY,
      type: OrderType.MARKET,
    });

    const [tooDear] = await router.route('buyOnce', aapl, [{advice: shares('300'), slot: 'entry'}]);
    const [placed] = await router.route('buyOnce', aapl, [{advice: shares('100'), slot: 'entry'}]);

    const [free] = await router.route('buyOnce', msft, [{advice: shares('0'), slot: 'entry'}]);

    expect(tooDear?.status, '5 shares at 300 cost more than the 1000 there is').toBe('waiting');
    expect(placed?.status, 'a venue like Trading212 takes shares, not cash').toBe('placed');
    expect(free?.status, 'a price of 0 holds back nothing').toBe('refused');
  });

  it('keeps a withdrawn placement it cannot find yet, so it can be cancelled once it turns up', async () => {
    const {broker, journal, router} = createAccount();
    broker.failNextLimit = 'lost';
    await router.route('scalp', aapl, [{advice: limitBuy('90'), slot: 'entry'}]);

    const outcomes = await router.route('scalp', aapl, []);

    expect(outcomes.map(outcome => outcome.status)).toEqual(['waiting']);
    expect(await journal.entries('AAPL/USD'), 'still followed, not forgotten').toHaveLength(1);
  });

  it('holds the cash of a buy whose answer was lost, until it is found', async () => {
    const {broker, router} = createAccount('1000');
    broker.failNextLimit = 'lost';
    await router.route('momentum', aapl, [{advice: limitBuy('100', '8'), slot: 'entry'}]);

    const meanwhile = await router.route('scalp', msft, [{advice: limitBuy('100', '5'), slot: 'entry'}]);

    expect(
      meanwhile.map(outcome => outcome.status),
      'the 800 may be on its way to the broker, which has not counted it yet'
    ).toEqual(['waiting']);
  });

  it('lets nothing else on an instrument move while a lost placement may still land', async () => {
    const {broker, router} = createAccount();
    broker.failNextLimit = 'lost';
    await router.route('scalp', aapl, [{advice: limitBuy('90'), slot: 'entry'}]);

    const renamed = await router.route('scalp', aapl, [{advice: limitBuy('90'), slot: 'new-entry'}]);

    expect(
      renamed.map(outcome => `${outcome.slot} ${outcome.status}`),
      'a second buy beside one that may still arrive could buy twice'
    ).toEqual(['new-entry waiting', 'entry waiting']);
    expect(await broker.getOpenOrders(aapl)).toEqual([]);
  });

  it('promises the cash of a lost buy again after a restart, before sizing any other buy', async () => {
    const {broker, journal, router} = createAccount('1000');
    broker.failNextLimit = 'lost';
    await router.route('momentum', aapl, [{advice: limitBuy('100', '8'), slot: 'entry'}]);
    // Everything held in memory is gone; only the broker and the journal remain.
    const ledger = new AccountLedger({broker, store: new InMemoryOwnershipStore()});
    const restarted = new OrderRouter({broker, journal, ledger});

    const meanwhile = await restarted.route('scalp', msft, [{advice: limitBuy('100', '5'), slot: 'entry'}]);

    expect(
      meanwhile.map(outcome => outcome.status),
      'the 800 may still be on its way'
    ).toEqual(['waiting']);
  });

  it('gives an instrument up only once nothing of the strategy is unsettled in it', async () => {
    const {broker, ledger, router} = createAccount();
    broker.failNextLimit = 'lost';
    await router.route('momentum', aapl, [{advice: limitBuy('90'), slot: 'entry'}]);

    await router.releaseIfIdle('momentum', aapl);

    expect(ledger.ownerOf(aapl), "a lost order may still land, and the instrument has to be its owner's then").toBe(
      'momentum'
    );
  });

  it('refuses two orders for one slot before changing anything', async () => {
    const {broker, router} = createAccount();

    await expect(
      router.route('scalp', aapl, [
        {advice: limitBuy('90'), slot: 'entry'},
        {advice: limitBuy('91'), slot: 'entry'},
      ])
    ).rejects.toThrow('repeats');
    expect(await broker.getOpenOrders(aapl)).toEqual([]);
  });

  it('sizes two strategies buying at once against the cash the other has not taken', async () => {
    const {router} = createAccount('1000');
    const all: OrderAdvice = {
      amount: AllAvailableAmount,
      amountIn: 'base',
      price: '100',
      side: OrderSide.BUY,
      type: OrderType.LIMIT,
    };

    const [first, second] = await Promise.all([
      router.route('momentum', aapl, [{advice: all, slot: 'entry'}]),
      router.route('scalp', msft, [{advice: all, slot: 'entry'}]),
    ]);

    expect(first.map(outcome => outcome.status)).toEqual(['placed']);
    expect(
      second.map(outcome => outcome.status),
      'nothing left once the first took it all'
    ).toEqual(['waiting']);
  });

  it('tells whether the journal names an order of the strategy, not of another', async () => {
    const {router} = createAccount();
    await router.route('buyOnce', aapl, [{advice: limitBuy('100'), slot: 'entry'}]);

    expect(await router.journals('buyOnce', aapl)).toBe(true);
    expect(await router.journals('other', aapl)).toBe(false);
  });
});
