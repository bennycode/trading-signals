import Big from 'big.js';
import {describe, expect, it, vi} from 'vitest';
import {AlpacaBrokerMock, OrderSide, OrderType, TradingPair} from '@typedtrader/exchange';
import type {Candle, Fill} from '@typedtrader/exchange';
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

function createAccount(holdings: Record<string, string> = {USD: '10000'}) {
  const broker = new AlpacaBrokerMock({
    balances: new Map(
      Object.entries(holdings).map(([currency, amount]) => [currency, {available: new Big(amount), hold: new Big(0)}])
    ),
    feeRates: {[OrderType.LIMIT]: new Big(0), [OrderType.MARKET]: new Big(0)},
  });
  const store = new InMemoryOwnershipStore();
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
      const listBalances = vi.spyOn(broker, 'listBalances');

      await Promise.all([ledger.read(), ledger.read(), ledger.read()]);

      expect(
        listBalances,
        'the first starts a reading; the others queue one behind it and share that'
      ).toHaveBeenCalledTimes(2);
    });

    it('never answers a request with a reading that began before it was made', async () => {
      const {broker, ledger} = createAccount();
      const first = ledger.read();
      // Placed while the first reading is under way, so only a later reading can see the hold.
      broker.processCandle(candle(aapl, '100'));
      await broker.placeLimitOrder(aapl, {price: '90', side: OrderSide.BUY, size: '1'});

      const later = await ledger.read();
      await first;

      expect(later.balances.find(balance => balance.currency === 'USD')?.hold).toBe('90');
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

      await ledger.releaseIfIdle(aapl, 'momentum', await ledger.read());

      expect(ledger.ownerOf(aapl), 'free for another strategy').toBeUndefined();
    });

    it('keeps an instrument while a position in it is held', async () => {
      const {ledger} = createAccount({AAPL: '3', USD: '10000'});
      ledger.follow(aapl);
      await ledger.claim(aapl, 'momentum');

      await ledger.releaseIfIdle(aapl, 'momentum', await ledger.read());

      expect(ledger.ownerOf(aapl)).toBe('momentum');
    });
  });

  describe('cash', () => {
    it('keeps cash promised to an order on its way out of what the next order may spend', async () => {
      const {ledger} = createAccount();

      const release = ledger.reserve('USD', new Big('6000'));
      const whilePromised = await ledger.spendable(msft);
      release();
      release();
      const afterwards = await ledger.spendable(msft);

      expect(whilePromised.counter.toFixed(), 'a second strategy cannot spend the same dollars').toBe('4000');
      expect(afterwards.counter.toFixed(), 'released once, however often it is called').toBe('10000');
    });

    it('never reports less than nothing to spend', async () => {
      const {ledger} = createAccount();
      ledger.reserve('USD', new Big('12000'));

      expect((await ledger.spendable(aapl)).counter.toFixed()).toBe('0');
    });
  });

  it('hears every fill on the account through its one subscription', async () => {
    const {broker, ledger} = createAccount();
    await ledger.start();
    const fills: Fill[] = [];
    ledger.onFill(fill => fills.push(fill));
    broker.processCandle(candle(aapl, '100'));
    await broker.placeMarketOrder(aapl, {side: OrderSide.BUY, size: '1', sizeInCounter: false});

    broker.processCandle(candle(aapl, '100', 1));
    ledger.stop();
    broker.processCandle(candle(aapl, '100', 2));

    expect(fills.map(fill => fill.pair.base)).toEqual(['AAPL']);
  });
});
