import Big from 'big.js';
import {describe, expect, it} from 'vitest';
import {AlpacaBrokerMock, OrderSide, OrderType, TradingPair} from '@typedtrader/exchange';
import type {Candle, ExchangeAvailableBalance, Fill, PendingOrder} from '@typedtrader/exchange';
import {AccountLedger, InstrumentOwnedError} from './AccountLedger.js';
import {InMemoryOwnershipStore} from './OwnershipStore.js';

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

/*
 * Stand-ins a test can hold answers back from, or make fail once, written out rather than spied on:
 * tests here run concurrently, and a neighbour's mock restore can undo a spy halfway through a test.
 */
class TestBroker extends AlpacaBrokerMock {
  balanceReads = 0;
  readonly heldOpenOrders: Promise<PendingOrder[]>[] = [];
  readonly heldSpendable: Promise<ExchangeAvailableBalance>[] = [];

  override async listBalances() {
    this.balanceReads++;
    return super.listBalances();
  }

  override async getOpenOrders(pair: TradingPair) {
    return this.heldOpenOrders.shift() ?? super.getOpenOrders(pair);
  }

  override async getAvailableBalances(pair: TradingPair) {
    return this.heldSpendable.shift() ?? super.getAvailableBalances(pair);
  }
}

class TestStore extends InMemoryOwnershipStore {
  readonly failNext: {owners?: Error; setOwner?: Error} = {};

  override async owners() {
    const failure = this.failNext.owners;
    delete this.failNext.owners;
    if (failure) {
      throw failure;
    }
    return super.owners();
  }

  override async setOwner(instrument: string, strategyId: string) {
    const failure = this.failNext.setOwner;
    delete this.failNext.setOwner;
    if (failure) {
      throw failure;
    }
    return super.setOwner(instrument, strategyId);
  }
}

function createAccount(holdings: Record<string, string> = {USD: '10000'}) {
  const broker = new TestBroker({
    balances: new Map(
      Object.entries(holdings).map(([currency, amount]) => [currency, {available: new Big(amount), hold: new Big(0)}])
    ),
    feeRates: {[OrderType.LIMIT]: new Big(0), [OrderType.MARKET]: new Big(0)},
  });
  const store = new TestStore();
  return {broker, ledger: new AccountLedger({broker, store}), store};
}

describe('AccountLedger', () => {
  describe('read', () => {
    it('reads the balances and the open orders of every instrument it follows', async () => {
      const {broker, ledger} = createAccount();
      broker.processCandle(candle(aapl, '100'));
      await broker.placeLimitOrder(aapl, {price: '90', side: OrderSide.BUY, size: '1'});
      ledger.follow(aapl);
      ledger.follow(msft);

      const snapshot = await ledger.read();

      expect(snapshot.openOrders.get('AAPL/USD')).toHaveLength(1);
      expect(snapshot.openOrders.get('MSFT/USD')).toEqual([]);
      expect(snapshot.balances.find(balance => balance.currency === 'USD')?.hold).toBe('90');
    });

    it('answers everyone who asks at once with one reading', async () => {
      const {broker, ledger} = createAccount();

      await Promise.all([ledger.read(), ledger.read(), ledger.read()]);

      expect(broker.balanceReads, 'the first starts a reading; the others queue one behind it and share that').toBe(2);
    });

    it('never answers a request with a reading that began before it was made', async () => {
      const {broker, ledger} = createAccount();
      ledger.follow(aapl);
      const {promise: stale, resolve: answerStale} = Promise.withResolvers<PendingOrder[]>();
      broker.heldOpenOrders.push(stale);
      const first = ledger.read();
      // Placed while the first reading is still waiting for the broker, so only a later one sees it.
      broker.processCandle(candle(aapl, '100'));
      await broker.placeLimitOrder(aapl, {price: '90', side: OrderSide.BUY, size: '1'});

      const later = ledger.read();
      answerStale([]);

      expect((await first).openOrders.get('AAPL/USD'), 'the first began before the order existed').toEqual([]);
      expect((await later).openOrders.get('AAPL/USD'), 'asked for after it was placed').toHaveLength(1);
    });
  });

  describe('ownership', () => {
    it('gives each instrument one owner, and refuses it to anyone else', async () => {
      const {ledger, store} = createAccount();
      await ledger.start();

      await ledger.claim(aapl, 'momentum');
      await ledger.claim(aapl, 'momentum');

      await expect(ledger.claim(aapl, 'scalp')).rejects.toThrow(InstrumentOwnedError);
      expect(ledger.ownerOf(aapl)).toBe('momentum');
      expect(await store.owners(), 'kept across a restart').toEqual(new Map([['AAPL/USD', 'momentum']]));
    });

    it('takes up the owners it had before a restart', async () => {
      const {broker, store} = createAccount();
      await store.setOwner('AAPL/USD', 'momentum');
      const restarted = new AccountLedger({broker, store});

      await restarted.start();

      expect(restarted.ownerOf(aapl)).toBe('momentum');
    });

    it('gives an instrument up once nothing of it is held and nothing is working in it', async () => {
      const {ledger} = createAccount({AAPL: '0', USD: '10000'});
      ledger.follow(aapl);
      await ledger.claim(aapl, 'momentum');

      await ledger.releaseIfIdle(aapl, 'momentum');

      expect(ledger.ownerOf(aapl), 'free for another strategy').toBeUndefined();
    });

    it('keeps an instrument while an order is working in it, however recently placed', async () => {
      const {broker, ledger} = createAccount({AAPL: '0', USD: '10000'});
      await ledger.claim(aapl, 'momentum');
      broker.processCandle(candle(aapl, '100'));
      await broker.placeLimitOrder(aapl, {price: '90', side: OrderSide.BUY, size: '1'});

      await ledger.releaseIfIdle(aapl, 'momentum');

      expect(ledger.ownerOf(aapl), 'decided from a fresh reading, not one the caller had').toBe('momentum');
    });

    it('reads afresh in a turn, never sharing a reading that began before it', async () => {
      const {broker, ledger} = createAccount();
      ledger.follow(aapl);
      const {promise: stale, resolve: answerStale} = Promise.withResolvers<PendingOrder[]>();
      broker.heldOpenOrders.push(stale);
      const background = ledger.read();
      broker.processCandle(candle(aapl, '100'));
      await broker.placeLimitOrder(aapl, {price: '90', side: OrderSide.BUY, size: '1'});

      const inTurn = await ledger.withInstrument(aapl, turn => turn.read());
      answerStale([]);
      await background;

      expect(inTurn.openOrders.get('AAPL/USD'), 'an order placed a moment ago is never missed').toHaveLength(1);
    });

    it('lets a change claim its instrument within its own turn', async () => {
      const {ledger} = createAccount();

      const placed = await ledger.withInstrument(aapl, async turn => {
        await turn.claim('momentum');
        return 'placed';
      });

      expect(placed, 'a claim and a placement in one turn, with nothing able to come between them').toBe('placed');
      expect(ledger.ownerOf(aapl)).toBe('momentum');
    });

    it('refuses a change made through a turn that is over', async () => {
      const {ledger} = createAccount();
      const kept = await ledger.withInstrument(aapl, async turn => turn);

      await expect(kept.claim('momentum'), 'nothing would serialise it any more').rejects.toThrow('is over');
    });

    it('tries a failed start again rather than repeating its failure', async () => {
      const {broker, store} = createAccount();
      store.failNext.owners = new Error('database locked');
      const ledger = new AccountLedger({broker, store});

      await expect(ledger.start()).rejects.toThrow('database locked');
      await expect(ledger.start()).resolves.toBeUndefined();
    });

    it('waits for the owners from before a restart before granting a claim', async () => {
      const {broker, store} = createAccount();
      await store.setOwner('AAPL/USD', 'momentum');
      const restarted = new AccountLedger({broker, store});

      await expect(restarted.claim(aapl, 'scalp'), 'claimed before start() was called').rejects.toThrow(
        InstrumentOwnedError
      );
    });

    it('is not taken when keeping it fails', async () => {
      const {broker, store} = createAccount();
      store.failNext.setOwner = new Error('disk full');
      const ledger = new AccountLedger({broker, store});

      await expect(ledger.claim(aapl, 'momentum')).rejects.toThrow('disk full');

      expect(ledger.ownerOf(aapl), 'an owner that a restart would forget is no owner').toBeUndefined();
    });

    it('keeps an instrument while a position in it is held', async () => {
      const {ledger} = createAccount({AAPL: '3', USD: '10000'});
      ledger.follow(aapl);
      await ledger.claim(aapl, 'momentum');

      await ledger.releaseIfIdle(aapl, 'momentum');

      expect(ledger.ownerOf(aapl)).toBe('momentum');
    });
  });

  describe('cash', () => {
    it('sizes two orders taking cash at once one after the other', async () => {
      const {ledger} = createAccount();

      const [first, second] = await Promise.all([
        ledger.takeSpendable(aapl, spendable => spendable.counter),
        ledger.takeSpendable(msft, spendable => spendable.counter),
      ]);

      expect(first.spendable.counter.toFixed()).toBe('10000');
      expect(
        second.spendable.counter.toFixed(),
        'the second asked before the first took anything, and still cannot spend the same dollars'
      ).toBe('0');
    });

    it('still counts cash released while a read was waiting for the broker', async () => {
      const {broker, ledger} = createAccount();
      const {release} = await ledger.takeSpendable(aapl, () => new Big('6000'));
      const {promise: answer, resolve: respond} = Promise.withResolvers<ExchangeAvailableBalance>();
      broker.heldSpendable.push(answer);

      const reading = ledger.takeSpendable(msft, spendable => spendable.counter);
      release();
      // The broker answers from before the first order reached it, so its cash still looks free.
      respond({base: new Big(0), counter: new Big('10000')});

      expect(
        (await reading).spendable.counter.toFixed(),
        'released after the read began, so the broker answered without the order it was promised to'
      ).toBe('4000');
    });

    it('gives the cash back once released, however often that is asked', async () => {
      const {ledger} = createAccount();
      const {release} = await ledger.takeSpendable(aapl, () => new Big('6000'));

      const whileTaken = await ledger.takeSpendable(msft, () => new Big(0));
      release();
      release();
      const afterwards = await ledger.takeSpendable(msft, () => new Big(0));

      expect(whileTaken.spendable.counter.toFixed()).toBe('4000');
      expect(afterwards.spendable.counter.toFixed()).toBe('10000');
    });
  });

  it('hears every fill on the account through its one subscription', async () => {
    const {broker, ledger} = createAccount();
    // Started, stopped and started again before any of it finished: one subscription is left.
    await Promise.all([ledger.start(), ledger.stop(), ledger.start()]);
    const fills: Fill[] = [];
    ledger.onFill(fill => fills.push(fill));
    broker.processCandle(candle(aapl, '100'));
    await broker.placeMarketOrder(aapl, {side: OrderSide.BUY, size: '1', sizeInCounter: false});

    broker.processCandle(candle(aapl, '100', 1));
    await ledger.stop();
    broker.processCandle(candle(aapl, '100', 2));

    expect(fills.map(fill => fill.pair.base)).toEqual(['AAPL']);
  });
});
