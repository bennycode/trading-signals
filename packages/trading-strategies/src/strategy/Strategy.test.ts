import Big from 'big.js';
import {describe, expect, it, vi} from 'vitest';
import {OrderSide, OrderType, TradingPair} from '@typedtrader/exchange';
import type {CandleContext} from '../account/AccountStrategy.js';
import {batched, flatCandles} from '../engine/testCandles.js';
import type {OrderAdvice} from '../trader/TradingSessionTypes.js';
import {Strategy} from './Strategy.js';

type TestState = {
  counter: number;
  nested: {value: number};
};

class TestStrategy extends Strategy {
  static override NAME = 'test-strategy';

  constructor(state: TestState) {
    super({state});
  }

  get proxiedState(): TestState {
    return this.getProxiedState<TestState>();
  }

  protected override async processCandle(): Promise<void> {}
}

function makeStrategy() {
  const strategy = new TestStrategy({counter: 0, nested: {value: 1}});
  const onSave = vi.fn();
  strategy.onSave = onSave;
  return {onSave, strategy};
}

function getPersistedState(strategy: Strategy): Record<string, unknown> {
  const state = strategy.state;
  if (state === null) {
    throw new Error('Expected strategy state to be set');
  }
  return state;
}

describe('Strategy', () => {
  describe('setState', () => {
    it('merges the patch into the current state and fires onSave exactly once', () => {
      const {onSave, strategy} = makeStrategy();

      strategy.setState<TestState>({counter: 5, nested: {value: 2}});

      expect(strategy.state).toEqual({counter: 5, nested: {value: 2}});
      expect(onSave).toHaveBeenCalledTimes(1);
    });

    it('keeps untouched keys and updates the proxied state view', () => {
      const {strategy} = makeStrategy();

      strategy.setState<TestState>({nested: {value: 42}});

      expect(strategy.state).toEqual({counter: 0, nested: {value: 42}});
      expect(strategy.proxiedState.nested.value).toBe(42);
    });
  });

  describe('nested mutation trap', () => {
    it('throws instead of dropping a nested mutation made without setState', () => {
      const {onSave, strategy} = makeStrategy();

      expect(() => {
        strategy.proxiedState.nested.value = 99;
      }, 'nested state is frozen, so a write that would be lost on restart fails loudly').toThrow(TypeError);
      expect(onSave).not.toHaveBeenCalled();
    });

    it('merges a frozen nested object into a replacement via setState', () => {
      const {strategy} = makeStrategy();

      strategy.setState<TestState>({nested: {...strategy.proxiedState.nested, value: 7}});

      expect(strategy.state, 'reading and spreading frozen nested state still works').toEqual({
        counter: 0,
        nested: {value: 7},
      });
    });

    it('fires onSave for top-level assignments on the proxied state', () => {
      const {onSave, strategy} = makeStrategy();

      strategy.proxiedState.counter = 1;

      expect(onSave).toHaveBeenCalledTimes(1);
      expect(strategy.state).toEqual({counter: 1, nested: {value: 1}});
    });
  });

  describe('restoreState', () => {
    it('restores a state that was written via setState', () => {
      const {strategy} = makeStrategy();
      strategy.setState<TestState>({counter: 7, nested: {value: 3}});
      const persisted = structuredClone(getPersistedState(strategy));

      const restored = new TestStrategy({counter: 0, nested: {value: 1}});
      restored.restoreState(persisted);

      expect(restored.state).toEqual({counter: 7, nested: {value: 3}});
    });

    it('keeps restored keys when setState is called after restoreState', () => {
      const restored = new TestStrategy({counter: 0, nested: {value: 1}});
      restored.restoreState({counter: 7, nested: {value: 3}});

      restored.setState<TestState>({nested: {value: 4}});

      expect(restored.state).toEqual({counter: 7, nested: {value: 4}});
      expect(restored.proxiedState.counter).toBe(7);
    });

    it('serves the restored values to the strategy right away', () => {
      const {onSave, strategy} = makeStrategy();

      strategy.restoreState({counter: 7, nested: {value: 3}});

      expect(strategy.proxiedState, 'the strategy reads what was restored, not what it started with').toEqual({
        counter: 7,
        nested: {value: 3},
      });
      expect(onSave, 'adopting a snapshot is not a change worth writing back').not.toHaveBeenCalled();
    });

    it('drops keys the restored snapshot no longer has', () => {
      const strategy = new TestStrategy({counter: 0, nested: {value: 1}});

      strategy.restoreState({counter: 7});

      expect(strategy.proxiedState, 'a key gone from the snapshot must not survive in the strategy').toEqual({
        counter: 7,
      });
    });
  });

  describe('without state', () => {
    class StatelessStrategy extends Strategy {
      static override NAME = 'stateless-strategy';

      protected override async processCandle(): Promise<void> {}
    }

    it('throws when setState is called before any state exists', () => {
      const strategy = new StatelessStrategy();

      expect(() => strategy.setState({counter: 1})).toThrow('No state to update');
    });
  });

  describe('decide', () => {
    /** Advises whatever the test hands it, on every candle. */
    class Advising extends Strategy {
      static override NAME = 'advising';
      readonly #advice: OrderAdvice;
      constructor(advice: OrderAdvice) {
        super();
        this.#advice = advice;
      }
      protected override async processCandle(): Promise<OrderAdvice> {
        return this.#advice;
      }
    }
    const pair = new TradingPair('BTC', 'USDT');
    const contextAt = (price: string): CandleContext => ({
      candle: batched(flatCandles(1, price)[0] ?? missing()),
      market: {getRecentCandles: async () => [], getRecentCandlesForPairs: async () => new Map()},
      now: 0,
      owned: [pair],
      pair,
      snapshot: {balances: [], openOrders: new Map(), unread: new Set()},
      state: {
        baseBalance: new Big(0),
        baseBalanceOnHold: new Big(0),
        counterBalance: new Big(1000),
        feeRates: {[OrderType.LIMIT]: new Big(0), [OrderType.MARKET]: new Big(0)},
        hasOutstandingBuy: false,
        hasOutstandingSell: false,
        shortBase: new Big(0),
        tradingRules: {
          base_increment: '0.01',
          base_max_size: '10000',
          base_min_size: '0.01',
          counter_increment: '0.01',
          counter_min_size: '1',
          pair,
        },
      },
    });

    it('keeps a market buy of a quantity, and gives the router the close to hold its cost at', async () => {
      const strategy = new Advising({amount: '2', amountIn: 'base', side: OrderSide.BUY, type: OrderType.MARKET});

      const [decision] = await strategy.decide(contextAt('250'));

      expect(decision?.orders[0]?.advice).toMatchObject({amount: '2', amountIn: 'base', expectedPrice: new Big(250)});
    });

    it('tells the user why, once the advised order went out', async () => {
      const strategy = new Advising({
        amount: '1',
        amountIn: 'base',
        price: '1',
        reason: 'Bought the dip',
        side: OrderSide.BUY,
        type: OrderType.LIMIT,
      });
      const messages: string[] = [];
      strategy.onMessage = text => messages.push(text);
      await strategy.decide(contextAt('250'));
      const order = {id: '1', pair, price: '1', side: OrderSide.BUY, size: '1', type: OrderType.LIMIT} as const;

      strategy.onOutcome([{outcomes: [{reason: new Error('no cash'), slot: 'order', status: 'waiting'}], pair}]);
      const silent = [...messages];
      strategy.onOutcome([{outcomes: [{order, slot: 'order', status: 'placed'}], pair}]);

      expect(silent, 'an order that did not go out is not news').toEqual([]);
      expect(messages).toEqual(['Bought the dip']);
    });
  });
});

function missing(): never {
  throw new Error('A candle was asked for and none was made.');
}
