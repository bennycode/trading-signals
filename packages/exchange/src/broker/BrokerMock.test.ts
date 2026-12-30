import Big from 'big.js';
import {assert, describe, expect, it} from 'vitest';
import {BrokerMock, type BrokerMockSlippageConfig, type ExchangeMockBalance} from './BrokerMock.js';
import {type Candle, type FeeRate, type Fill, OrderSide, OrderType, type TradingRules} from './Broker.js';
import type {MarketDataSource} from './MarketDataSource.js';
import {TradingPair} from './TradingPair.js';
import {ms} from 'ms';

class TestExchangeMock extends BrokerMock {
  static readonly TEST_FEE_RATES: FeeRate = {
    [OrderType.LIMIT]: new Big(0.0015),
    [OrderType.MARKET]: new Big(0.0025),
  };

  static readonly TEST_TRADING_RULES = {
    base_increment: '0.0001',
    base_max_size: String(Number.MAX_SAFE_INTEGER),
    base_min_size: '0.0001',
    counter_increment: '0.01',
    counter_min_size: '1',
  };

  constructor(
    balances: Map<string, ExchangeMockBalance>,
    slippage?: BrokerMockSlippageConfig,
    marketData?: Pick<MarketDataSource, 'getCandles'>
  ) {
    super({balances, marketData, slippage});
    this.setCachedFeeRates(TestExchangeMock.TEST_FEE_RATES);
  }

  async getFeeRates(): Promise<FeeRate> {
    return TestExchangeMock.TEST_FEE_RATES;
  }

  async getTradingRules(pair: TradingPair): Promise<TradingRules> {
    return {...TestExchangeMock.TEST_TRADING_RULES, pair};
  }

  getName() {
    return 'TestExchange';
  }

  getSmallestInterval() {
    return ms('1m');
  }
}

const pair = new TradingPair('BTC', 'USD');

function createCandle(overrides: Partial<Candle> & {open: string; close: string}): Candle {
  const openNum = parseFloat(overrides.open);
  const closeNum = parseFloat(overrides.close);
  return {
    base: 'BTC',
    close: overrides.close,
    counter: 'USD',
    high: overrides.high ?? String(Math.max(openNum, closeNum)),
    low: overrides.low ?? String(Math.min(openNum, closeNum)),
    open: overrides.open,
    openTimeInISO: overrides.openTimeInISO ?? '2025-01-01T00:00:00.000Z',
    openTimeInMillis: overrides.openTimeInMillis ?? 1735689600000,
    sizeInMillis: overrides.sizeInMillis ?? 60000,
    volume: overrides.volume ?? '100',
  };
}

function createExchange(baseAmount: string, counterAmount: string, slippage?: BrokerMockSlippageConfig) {
  return new TestExchangeMock(
    new Map([
      ['BTC', {available: new Big(baseAmount), hold: new Big(0)}],
      ['USD', {available: new Big(counterAmount), hold: new Big(0)}],
    ]),
    slippage
  );
}

describe('BrokerMock', () => {
  describe('getRecentCandles', () => {
    const ONE_DAY = ms('1d');
    const firstDay = Date.UTC(2025, 0, 1);
    const days = Array.from({length: 60}, (_, day) =>
      createCandle({
        close: '100',
        open: '100',
        openTimeInISO: new Date(firstDay + day * ONE_DAY).toISOString(),
        openTimeInMillis: firstDay + day * ONE_DAY,
        sizeInMillis: ONE_DAY,
      })
    );
    /** Serves the candles opening inside the requested window, like a real data source. */
    const marketData: Pick<MarketDataSource, 'getCandles'> = {
      getCandles: async (_pair, {startTimeFirstCandle, startTimeLastCandle}) =>
        days.filter(
          c =>
            c.openTimeInMillis >= Date.parse(startTimeFirstCandle) &&
            c.openTimeInMillis <= Date.parse(startTimeLastCandle)
        ),
    };

    it('has no history without market data', async () => {
      const exchange = createExchange('0', '1000');

      expect(await exchange.getRecentCandles(pair, 5, ONE_DAY)).toEqual([]);
    });

    it('fetches the candles that closed before its current time', async () => {
      const exchange = new TestExchangeMock(new Map(), undefined, marketData);
      const thirtySecondDay = days[31];
      assert.exists(thirtySecondDay);
      exchange.setStartTime(thirtySecondDay.openTimeInISO);

      const history = await exchange.getRecentCandles(pair, 5, ONE_DAY);

      expect(history, 'the five days before the start, oldest first').toEqual(days.slice(26, 31));
    });

    it('stops one candle short of the one getLatestCandle reports', async () => {
      const exchange = new TestExchangeMock(new Map(), undefined, marketData);
      const thirtySecondDay = days[31];
      assert.exists(thirtySecondDay);
      exchange.processCandle(thirtySecondDay);

      expect(await exchange.getLatestCandle(pair, ONE_DAY), 'the bar being processed is the price as of now').toEqual(
        thirtySecondDay
      );
      expect(
        (await exchange.getRecentCandles(pair, 1, ONE_DAY)).at(-1),
        'warm-up must not see the bar under test, so the two are deliberately one candle apart and cannot be merged'
      ).toEqual(days[30]);
    });
  });

  describe('getTime', () => {
    it('reports the start time until the first candle, then the candle time', async () => {
      const exchange = createExchange('0', '1000');
      exchange.setStartTime('2025-01-01T00:00:00.000Z');

      expect(await exchange.getTime(), 'before any candle, e.g. while a strategy warms up').toBe(
        '2025-01-01T00:00:00.000Z'
      );

      exchange.processCandle(
        createCandle({
          close: '100',
          open: '100',
          openTimeInISO: '2025-01-01T00:01:00.000Z',
          openTimeInMillis: 1735689660000,
        })
      );
      expect(await exchange.getTime()).toBe('2025-01-01T00:01:00.000Z');
    });
  });

  describe('market orders', () => {
    it('fills market buy order at the next candle open price', async () => {
      const exchange = createExchange('0', '10000');

      // Process first candle to set current state
      exchange.processCandle(createCandle({close: '100', open: '100'}));

      // Place market buy order
      await exchange.placeMarketOrder(pair, {
        side: OrderSide.BUY,
        size: '1',
        sizeInCounter: false,
      });

      // Process next candle — order should fill at this candle's open
      const fills = exchange.processCandle(
        createCandle({close: '110', open: '105', openTimeInISO: '2025-01-01T00:01:00.000Z'})
      );

      expect(fills).toHaveLength(1);
      expect(fills[0]?.price).toBe('105');
      expect(fills[0]?.side).toBe(OrderSide.BUY);
    });

    it('fills market sell order at the next candle open price', async () => {
      const exchange = createExchange('5', '0');

      exchange.processCandle(createCandle({close: '100', open: '100'}));

      await exchange.placeMarketOrder(pair, {
        side: OrderSide.SELL,
        size: '2',
        sizeInCounter: false,
      });

      const fills = exchange.processCandle(
        createCandle({close: '95', open: '98', openTimeInISO: '2025-01-01T00:01:00.000Z'})
      );

      expect(fills).toHaveLength(1);
      expect(fills[0]?.price).toBe('98');
      expect(fills[0]?.side).toBe(OrderSide.SELL);
    });

    it('converts a counter-sized (notional) market buy at the fill price with the fee inside the spend', async () => {
      const exchange = createExchange('0', '10000');

      exchange.processCandle(createCandle({close: '100', open: '100'}));

      await exchange.placeMarketOrder(pair, {
        side: OrderSide.BUY,
        size: '1000',
        sizeInCounter: true,
      });

      // Converts at the NEXT candle's open (105), not at the stale price seen at placement time (100)
      const fills = exchange.processCandle(
        createCandle({close: '110', open: '105', openTimeInISO: '2025-01-01T00:01:00.000Z'})
      );

      expect(fills).toHaveLength(1);
      const fill = fills[0];
      expect(fill?.price).toBe('105');

      // The 0.25% taker fee comes out of the 1000 USD spend, so net = 1000 / 1.0025
      const net = new Big('1000').div('1.0025');
      expect(new Big(fill?.fee ?? 0).toFixed(8)).toBe(new Big('1000').minus(net).toFixed(8));
      expect(new Big(fill?.size ?? 0).toFixed(8)).toBe(net.div('105').toFixed(8));

      // Exactly the notional amount left the counter balance — no more, no less
      const balances = await exchange.getAvailableBalances(pair);
      expect(balances.counter.toFixed(2)).toBe('9000.00');
      expect(balances.base.eq(fill?.size ?? 0)).toBe(true);
    });

    it('buys only what the cash pays for when the next candle opens higher', async () => {
      const exchange = createExchange('0', '1002.5');
      exchange.processCandle(createCandle({close: '100', open: '100'}));
      // Exactly the balance at 100, the 0.25% fee included.
      await exchange.placeMarketOrder(pair, {side: OrderSide.BUY, size: '10', sizeInCounter: false});

      const [fill] = exchange.processCandle(createCandle({close: '190', open: '190'}));

      expect(fill?.size, '1002.5 / (190 * 1.0025), rounded down to the increment').toBe('5.2631');
      expect(fill?.fee, 'charged on what was bought').toBe('2.4999725');
      const {base, counter} = await exchange.getAvailableBalances(pair);
      expect(base.toFixed()).toBe('5.2631');
      expect(counter.toFixed(), 'the backtest never borrows').toBe('0.0110275');
      expect((await exchange.listBalances()).map(balance => balance.hold)).toEqual(['0', '0']);
    });

    it('pays for a higher open from free cash before buying less', async () => {
      const exchange = createExchange('0', '2005');
      exchange.processCandle(createCandle({close: '100', open: '100'}));
      await exchange.placeMarketOrder(pair, {side: OrderSide.BUY, size: '10', sizeInCounter: false});

      const [fill] = exchange.processCandle(createCandle({close: '200', open: '200'}));

      expect(fill?.size).toBe('10');
      expect((await exchange.getAvailableBalances(pair)).counter.toFixed()).toBe('0');
    });

    it('leaves the cash of another resting order alone', async () => {
      const exchange = createExchange('0', '2005');
      exchange.processCandle(createCandle({close: '100', open: '100'}));
      await exchange.placeLimitOrder(pair, {price: '50', side: OrderSide.BUY, size: '10'});
      await exchange.placeMarketOrder(pair, {side: OrderSide.BUY, size: '15', sizeInCounter: false});

      const [fill] = exchange.processCandle(createCandle({close: '200', open: '200'}));

      const {counter} = await exchange.getAvailableBalances(pair);
      expect(fill?.size, '2005 less the 500.75 reserved for the limit order').toBe('7.5024');
      expect(counter.gte(0) && counter.lt(1)).toBe(true);
    });

    it('drops a market buy that cannot pay for the smallest size', async () => {
      const exchange = createExchange('0', '1');
      exchange.processCandle(createCandle({close: '100', open: '100'}));
      await exchange.placeMarketOrder(pair, {side: OrderSide.BUY, size: '0.005', sizeInCounter: false});

      expect(exchange.processCandle(createCandle({close: '20000', open: '20000'}))).toEqual([]);

      expect(await exchange.getOpenOrders(pair)).toEqual([]);
      expect((await exchange.getAvailableBalances(pair)).counter.toFixed(), 'the reserved cash is free again').toBe(
        '1'
      );
    });

    it('drops a market buy cut below the minimum size, though the increment is finer', async () => {
      class CoarseMinimum extends TestExchangeMock {
        override async getTradingRules(pair: TradingPair): Promise<TradingRules> {
          return {...(await super.getTradingRules(pair)), base_min_size: '1'};
        }
      }
      const exchange = new CoarseMinimum(new Map([['USD', {available: new Big('101'), hold: new Big(0)}]]));
      exchange.processCandle(createCandle({close: '100', open: '100'}));
      await exchange.placeMarketOrder(pair, {side: OrderSide.BUY, size: '1', sizeInCounter: false});

      expect(exchange.processCandle(createCandle({close: '110', open: '110'}))).toEqual([]);
    });

    it('keeps a market order open while other instruments trade', async () => {
      const exchange = createExchange('0', '1000');
      exchange.processCandle(createCandle({close: '100', open: '100'}));
      await exchange.placeMarketOrder(pair, {side: OrderSide.BUY, size: '1', sizeInCounter: false});

      exchange.processCandle({...createCandle({close: '5', open: '5'}), base: 'ETH'});

      expect(await exchange.getOpenOrders(pair)).toHaveLength(1);
    });

    it('releases the full hold when a counter-sized market buy is canceled', async () => {
      const exchange = createExchange('0', '10000');

      exchange.processCandle(createCandle({close: '100', open: '100'}));

      await exchange.placeMarketOrder(pair, {
        side: OrderSide.BUY,
        size: '1000',
        sizeInCounter: true,
      });
      await exchange.cancelOpenOrders(pair);

      const balances = await exchange.getAvailableBalances(pair);
      expect(balances.counter.toFixed(2)).toBe('10000.00');

      const [btc, usd] = await exchange.listBalances();
      expect(btc?.hold).toBe('0');
      expect(usd?.hold).toBe('0');
    });
  });

  describe('limit orders', () => {
    it('holds the fee along with the cost of a limit buy', async () => {
      const exchange = createExchange('0', '1000');

      await exchange.placeLimitOrder(pair, {price: '100', side: OrderSide.BUY, size: '1'});

      const usd = (await exchange.listBalances()).find(balance => balance.currency === 'USD');
      expect(usd?.hold).toBe('100.15');
    });

    it('fills limit buy when candle low reaches the limit price', async () => {
      const exchange = createExchange('0', '10000');

      exchange.processCandle(createCandle({close: '100', open: '100'}));

      await exchange.placeLimitOrder(pair, {
        price: '95',
        side: OrderSide.BUY,
        size: '1',
      });

      // Next candle: open=98, low=93 — limit price 95 is reachable
      const fills = exchange.processCandle(
        createCandle({close: '96', high: '99', low: '93', open: '98', openTimeInISO: '2025-01-01T00:01:00.000Z'})
      );

      expect(fills).toHaveLength(1);
      // Fill at limit price since open (98) > limit (95)
      expect(fills[0]?.price).toBe('95');
    });

    it('stays pending when limit buy price is not reached', async () => {
      const exchange = createExchange('0', '10000');

      exchange.processCandle(createCandle({close: '100', open: '100'}));

      await exchange.placeLimitOrder(pair, {
        price: '90',
        side: OrderSide.BUY,
        size: '1',
      });

      // Next candle: low=92, doesn't reach limit price of 90
      const fills = exchange.processCandle(
        createCandle({close: '96', high: '99', low: '92', open: '98', openTimeInISO: '2025-01-01T00:01:00.000Z'})
      );

      expect(fills).toHaveLength(0);
      expect(exchange.getPendingOrders()).toHaveLength(1);
    });

    it('gives price improvement when candle opens below limit buy price', async () => {
      const exchange = createExchange('0', '10000');

      exchange.processCandle(createCandle({close: '500', open: '500'}));

      await exchange.placeLimitOrder(pair, {
        price: '500',
        side: OrderSide.BUY,
        size: '1',
      });

      // Next candle opens at 360, well below limit of 500 → price improvement
      const fills = exchange.processCandle(
        createCandle({close: '380', high: '400', low: '350', open: '360', openTimeInISO: '2025-01-01T00:01:00.000Z'})
      );

      expect(fills).toHaveLength(1);
      expect(fills[0]?.price).toBe('360');
    });

    it('fills limit sell when candle high reaches the limit price', async () => {
      const exchange = createExchange('5', '0');

      exchange.processCandle(createCandle({close: '100', open: '100'}));

      await exchange.placeLimitOrder(pair, {
        price: '105',
        side: OrderSide.SELL,
        size: '2',
      });

      // Next candle: open=102, high=108 — limit price 105 is reachable
      const fills = exchange.processCandle(
        createCandle({close: '106', high: '108', low: '101', open: '102', openTimeInISO: '2025-01-01T00:01:00.000Z'})
      );

      expect(fills).toHaveLength(1);
      // Fill at limit price since open (102) < limit (105)
      expect(fills[0]?.price).toBe('105');
    });

    it('gives price improvement when candle opens above limit sell price', async () => {
      const exchange = createExchange('5', '0');

      exchange.processCandle(createCandle({close: '100', open: '100'}));

      await exchange.placeLimitOrder(pair, {
        price: '400',
        side: OrderSide.SELL,
        size: '2',
      });

      // Next candle opens at 450, above limit of 400 → price improvement
      const fills = exchange.processCandle(
        createCandle({close: '430', high: '460', low: '420', open: '450', openTimeInISO: '2025-01-01T00:01:00.000Z'})
      );

      expect(fills).toHaveLength(1);
      expect(fills[0]?.price).toBe('450');
    });
  });

  describe('stop orders', () => {
    const next = (bar: {high: string; low: string; open: string; close: string}) =>
      createCandle({...bar, openTimeInISO: '2025-01-01T00:01:00.000Z', openTimeInMillis: 1735689660000});

    it('rests while the market stays above a stop sell', async () => {
      const exchange = createExchange('5', '0');
      exchange.processCandle(createCandle({close: '100', open: '100'}));
      await exchange.placeStopOrder(pair, {side: OrderSide.SELL, size: '2', stopPrice: '95'});

      const fills = exchange.processCandle(next({close: '98', high: '101', low: '96', open: '99'}));

      expect(fills, 'the low of 96 never reached the trigger at 95').toHaveLength(0);
      expect(await exchange.getOpenOrders(pair)).toHaveLength(1);
    });

    it('sells at the trigger once the market trades through it', async () => {
      const exchange = createExchange('5', '0');
      exchange.processCandle(createCandle({close: '100', open: '100'}));
      await exchange.placeStopOrder(pair, {side: OrderSide.SELL, size: '2', stopPrice: '95'});

      const fills = exchange.processCandle(next({close: '93', high: '99', low: '92', open: '98'}));

      expect(fills).toHaveLength(1);
      expect(fills[0]?.price).toBe('95');
      expect(fills[0]?.size).toBe('2');
    });

    it('sells at the open when the market gaps through the trigger', async () => {
      const exchange = createExchange('5', '0');
      exchange.processCandle(createCandle({close: '100', open: '100'}));
      await exchange.placeStopOrder(pair, {side: OrderSide.SELL, size: '2', stopPrice: '95'});

      const fills = exchange.processCandle(next({close: '88', high: '91', low: '87', open: '90'}));

      expect(fills[0]?.price, 'nothing traded at 95 on a bar that opened at 90').toBe('90');
    });

    it('slips from where it was triggered, like the market order it becomes', async () => {
      const exchange = createExchange('5', '0', {rate: new Big('0.01')});
      exchange.processCandle(createCandle({close: '100', open: '100'}));
      await exchange.placeStopOrder(pair, {side: OrderSide.SELL, size: '2', stopPrice: '95'});

      const fills = exchange.processCandle(next({close: '93', high: '99', low: '92', open: '98'}));

      expect(fills[0]?.price).toBe('94.05');
    });

    it('holds the base it would sell, and releases it on cancel', async () => {
      const exchange = createExchange('5', '0');
      exchange.processCandle(createCandle({close: '100', open: '100'}));
      await exchange.placeStopOrder(pair, {side: OrderSide.SELL, size: '2', stopPrice: '95'});

      const held = await exchange.getAvailableBalances(pair);
      expect(held.base.toFixed(), 'a resting stop has taken what it protects off the table').toBe('3');

      await exchange.cancelOpenOrders(pair);

      const released = await exchange.getAvailableBalances(pair);
      expect(released.base.toFixed()).toBe('5');
    });

    it('refuses a trigger that rounds to zero, before holding anything', async () => {
      const exchange = createExchange('5', '1000');
      exchange.processCandle(createCandle({close: '100', open: '100'}));

      await expect(
        exchange.placeStopOrder(pair, {side: OrderSide.SELL, size: '1', stopPrice: '0.004'})
      ).rejects.toThrow('rounds to zero or below');
      expect((await exchange.getAvailableBalances(pair)).base.toFixed(), 'nothing was held').toBe('5');
    });

    it('refuses a sell stop the market has already traded through', async () => {
      const exchange = createExchange('5', '0');
      exchange.processCandle(createCandle({close: '94', open: '96'}));

      await expect(exchange.placeStopOrder(pair, {side: OrderSide.SELL, size: '2', stopPrice: '95'})).rejects.toThrow(
        'not below the last price'
      );
    });

    it('refuses a stop buy, whose gapped fill the reserved cash need not cover', async () => {
      const exchange = createExchange('0', '1000');
      exchange.processCandle(createCandle({close: '100', open: '100'}));

      await expect(exchange.placeStopOrder(pair, {side: OrderSide.BUY, size: '1', stopPrice: '105'})).rejects.toThrow(
        'not simulated'
      );
    });

    it('leaves a resting stop untouched when asked to move it to a stop-limit it cannot place', async () => {
      const exchange = createExchange('5', '0');
      exchange.processCandle(createCandle({close: '100', open: '100'}));
      const stop = await exchange.placeStopOrder(pair, {side: OrderSide.SELL, size: '2', stopPrice: '95'});

      await expect(exchange.replaceStopOrder(pair, stop, {price: '96', stopPrice: '97'})).rejects.toThrow(
        'cannot place a stop-limit'
      );
      expect(
        (await exchange.getOpenOrders(pair)).map(order => order.id),
        'the caller still holds the id of the stop protecting it'
      ).toEqual([stop.id]);
    });

    it('refuses a stop-limit, whose fill a bar cannot settle', async () => {
      const exchange = createExchange('5', '0');
      exchange.processCandle(createCandle({close: '100', open: '100'}));

      expect(exchange.supportsStopLimitOrders).toBe(false);
      await expect(
        exchange.placeStopLimitOrder(pair, {price: '94', side: OrderSide.SELL, size: '2', stopPrice: '95'})
      ).rejects.toThrow('not simulated');
    });

    it('refuses a stop worth less than the minimum order value', async () => {
      const exchange = createExchange('5', '0');
      exchange.processCandle(createCandle({close: '100', open: '100'}));

      await expect(
        exchange.placeStopOrder(pair, {side: OrderSide.SELL, size: '0.001', stopPrice: '95'}),
        '0.001 at 95 is 0.095, below the minimum of 1 a limit order at the same price is refused for'
      ).rejects.toThrow('violates the trading rules');
    });

    it('judges a stop against the last price of its own instrument', async () => {
      const exchange = createExchange('5', '0');
      exchange.processCandle(createCandle({close: '100', open: '100'}));
      exchange.processCandle({...createCandle({close: '20', open: '20'}), base: 'SOL'});

      await expect(
        exchange.placeStopOrder(pair, {side: OrderSide.SELL, size: '2', stopPrice: '95'}),
        'BTC last traded at 100, so a stop at 95 has not been reached; SOL at 20 is beside the point'
      ).resolves.toMatchObject({stopPrice: '95'});
    });

    it('matches orders only against candles of their own instrument', async () => {
      const exchange = createExchange('5', '0');
      exchange.processCandle(createCandle({close: '100', open: '100'}));
      await exchange.placeStopOrder(pair, {side: OrderSide.SELL, size: '2', stopPrice: '95'});

      const fills = exchange.processCandle({
        ...next({close: '20', high: '21', low: '19', open: '20'}),
        base: 'SOL',
      });

      expect(fills, 'a SOL price of 20 says nothing about where BTC traded').toHaveLength(0);
    });
  });

  describe('balance tracking', () => {
    it('puts counter on hold when placing a buy order', async () => {
      const exchange = createExchange('0', '10000');

      exchange.processCandle(createCandle({close: '100', open: '100'}));

      await exchange.placeLimitOrder(pair, {
        price: '100',
        side: OrderSide.BUY,
        size: '1',
      });

      const balances = await exchange.listBalances();
      const usdBalance = balances.find(b => b.currency === 'USD')!;
      // 1 * 100 = 100, plus fee estimate
      expect(parseFloat(usdBalance.available)).toBeLessThan(10000);
      expect(parseFloat(usdBalance.hold)).toBeGreaterThan(0);
    });

    it('puts base on hold when placing a sell order', async () => {
      const exchange = createExchange('5', '0');

      exchange.processCandle(createCandle({close: '100', open: '100'}));

      await exchange.placeLimitOrder(pair, {
        price: '100',
        side: OrderSide.SELL,
        size: '2',
      });

      const balances = await exchange.listBalances();
      const btcBalance = balances.find(b => b.currency === 'BTC')!;
      expect(btcBalance.available).toBe('3');
      expect(btcBalance.hold).toBe('2');
    });

    it('releases hold on cancel', async () => {
      const exchange = createExchange('5', '0');

      exchange.processCandle(createCandle({close: '100', open: '100'}));

      const order = await exchange.placeLimitOrder(pair, {
        price: '100',
        side: OrderSide.SELL,
        size: '2',
      });

      await exchange.cancelOrderById(pair, order.id);

      const balances = await exchange.listBalances();
      const btcBalance = balances.find(b => b.currency === 'BTC')!;
      expect(btcBalance.available).toBe('5');
      expect(btcBalance.hold).toBe('0');
    });

    it('rejects orders with insufficient balance', async () => {
      const exchange = createExchange('0', '50');

      exchange.processCandle(createCandle({close: '100', open: '100'}));

      // Trying to buy 1 BTC at $100 = $100 needed, but only $50 available
      await expect(
        exchange.placeLimitOrder(pair, {
          price: '100',
          side: OrderSide.BUY,
          size: '1',
        })
      ).rejects.toThrow('Insufficient');
    });
  });

  describe('fee deduction', () => {
    it('deducts fees on fill', async () => {
      const exchange = createExchange('5', '0');

      exchange.processCandle(createCandle({close: '100', open: '100'}));

      await exchange.placeLimitOrder(pair, {
        price: '100',
        side: OrderSide.SELL,
        size: '1',
      });

      const fills = exchange.processCandle(
        createCandle({close: '100', high: '100', low: '100', open: '100', openTimeInISO: '2025-01-01T00:01:00.000Z'})
      );

      expect(fills).toHaveLength(1);
      // Fee: 1 * 100 * 0.0015 = 0.15
      expect(fills[0]?.fee).toBe('0.15');

      // Counter balance: revenue (100) - fee (0.15) = 99.85
      const balances = await exchange.listBalances();
      const usdBalance = balances.find(b => b.currency === 'USD')!;
      expect(usdBalance.available).toBe('99.85');
    });
  });

  describe('slippage', () => {
    it('fills a market buy above the candle open when slippage is configured', async () => {
      const exchange = createExchange('0', '10000', {rate: new Big('0.01')});

      exchange.processCandle(createCandle({close: '100', open: '100'}));

      await exchange.placeMarketOrder(pair, {
        side: OrderSide.BUY,
        size: '1',
        sizeInCounter: false,
      });

      const fills = exchange.processCandle(
        createCandle({close: '110', open: '105', openTimeInISO: '2025-01-01T00:01:00.000Z'})
      );

      expect(fills).toHaveLength(1);
      expect(fills[0]?.price, '105 open + 1% slippage').toBe('106.05');
    });

    it('fills a market sell below the candle open when slippage is configured', async () => {
      const exchange = createExchange('5', '0', {rate: new Big('0.01')});

      exchange.processCandle(createCandle({close: '100', open: '100'}));

      await exchange.placeMarketOrder(pair, {
        side: OrderSide.SELL,
        size: '2',
        sizeInCounter: false,
      });

      const fills = exchange.processCandle(
        createCandle({close: '95', open: '98', openTimeInISO: '2025-01-01T00:01:00.000Z'})
      );

      expect(fills).toHaveLength(1);
      expect(fills[0]?.price, '98 open - 1% slippage').toBe('97.02');
    });

    it('applies slippage to a counter-sized (notional) market buy', async () => {
      const exchange = createExchange('0', '10000', {rate: new Big('0.01')});

      exchange.processCandle(createCandle({close: '100', open: '100'}));

      await exchange.placeMarketOrder(pair, {
        side: OrderSide.BUY,
        size: '1000',
        sizeInCounter: true,
      });

      const fills = exchange.processCandle(
        createCandle({close: '110', open: '105', openTimeInISO: '2025-01-01T00:01:00.000Z'})
      );

      expect(fills).toHaveLength(1);
      const fill = fills[0];
      expect(fill?.price, '105 open + 1% slippage').toBe('106.05');

      const net = new Big('1000').div('1.0025');
      expect(new Big(fill?.fee ?? 0).toFixed(8)).toBe(new Big('1000').minus(net).toFixed(8));
      expect(new Big(fill?.size ?? 0).toFixed(8)).toBe(net.div('106.05').toFixed(8));
    });

    it('clamps a slipped market buy to the candle high when the rate would fill above it', async () => {
      const exchange = createExchange('0', '10000', {rate: new Big('0.05')});

      exchange.processCandle(createCandle({close: '100', open: '100'}));

      await exchange.placeMarketOrder(pair, {
        side: OrderSide.BUY,
        size: '1',
        sizeInCounter: false,
      });

      const fills = exchange.processCandle(
        createCandle({close: '100', high: '100.5', low: '99.5', open: '100', openTimeInISO: '2025-01-01T00:01:00.000Z'})
      );

      expect(fills).toHaveLength(1);
      expect(fills[0]?.price, '100 open + 5% slippage would be 105, clamped to the candle high').toBe('100.5');
    });

    it('clamps a slipped market sell to the candle low when the rate would fill below it', async () => {
      const exchange = createExchange('5', '0', {rate: new Big('0.05')});

      exchange.processCandle(createCandle({close: '100', open: '100'}));

      await exchange.placeMarketOrder(pair, {
        side: OrderSide.SELL,
        size: '1',
        sizeInCounter: false,
      });

      const fills = exchange.processCandle(
        createCandle({close: '100', high: '100.5', low: '99.5', open: '100', openTimeInISO: '2025-01-01T00:01:00.000Z'})
      );

      expect(fills).toHaveLength(1);
      expect(fills[0]?.price, '100 open - 5% slippage would be 95, clamped to the candle low').toBe('99.5');
    });

    it('fills a market buy above the candle high when clamping is disabled', async () => {
      const exchange = createExchange('0', '10000', {clamp: false, rate: new Big('0.05')});

      exchange.processCandle(createCandle({close: '100', open: '100'}));

      await exchange.placeMarketOrder(pair, {
        side: OrderSide.BUY,
        size: '1',
        sizeInCounter: false,
      });

      const fills = exchange.processCandle(
        createCandle({close: '100', high: '100.5', low: '99.5', open: '100', openTimeInISO: '2025-01-01T00:01:00.000Z'})
      );

      expect(fills).toHaveLength(1);
      expect(fills[0]?.price, 'the full 5% rate, above the 100.5 candle high').toBe('105');
    });

    it('fills a market sell below the candle low when clamping is disabled', async () => {
      const exchange = createExchange('5', '0', {clamp: false, rate: new Big('0.05')});

      exchange.processCandle(createCandle({close: '100', open: '100'}));

      await exchange.placeMarketOrder(pair, {
        side: OrderSide.SELL,
        size: '1',
        sizeInCounter: false,
      });

      const fills = exchange.processCandle(
        createCandle({close: '100', high: '100.5', low: '99.5', open: '100', openTimeInISO: '2025-01-01T00:01:00.000Z'})
      );

      expect(fills).toHaveLength(1);
      expect(fills[0]?.price, 'the full 5% rate, below the 99.5 candle low').toBe('95');
    });

    it('applies no slippage to a clamped buy when the candle opens at its high', async () => {
      const exchange = createExchange('0', '10000', {rate: new Big('0.05')});

      exchange.processCandle(createCandle({close: '100', open: '100'}));

      await exchange.placeMarketOrder(pair, {
        side: OrderSide.BUY,
        size: '1',
        sizeInCounter: false,
      });

      const fills = exchange.processCandle(
        createCandle({close: '98', high: '100', low: '97', open: '100', openTimeInISO: '2025-01-01T00:01:00.000Z'})
      );

      expect(fills).toHaveLength(1);
      expect(fills[0]?.price, 'the clamp caps the rate at the candle range, which is zero above the open').toBe('100');
    });

    it('defaults to zero slippage when not configured', async () => {
      const exchange = createExchange('0', '10000');

      exchange.processCandle(createCandle({close: '100', open: '100'}));

      await exchange.placeMarketOrder(pair, {
        side: OrderSide.BUY,
        size: '1',
        sizeInCounter: false,
      });

      const fills = exchange.processCandle(
        createCandle({close: '110', open: '105', openTimeInISO: '2025-01-01T00:01:00.000Z'})
      );

      expect(fills[0]?.price).toBe('105');
    });

    it('does not apply slippage to limit order fills', async () => {
      const exchange = createExchange('0', '10000', {rate: new Big('0.05')});

      exchange.processCandle(createCandle({close: '100', open: '100'}));

      await exchange.placeLimitOrder(pair, {
        price: '95',
        side: OrderSide.BUY,
        size: '1',
      });

      const fills = exchange.processCandle(
        createCandle({close: '96', high: '99', low: '93', open: '98', openTimeInISO: '2025-01-01T00:01:00.000Z'})
      );

      expect(fills).toHaveLength(1);
      expect(fills[0]?.price, 'unaffected by the 5% market-order slippage rate').toBe('95');
    });

    it('rejects a slippage rate outside [0, 1)', () => {
      expect(() => createExchange('0', '10000', {rate: new Big('1')})).toThrow('must be within [0, 1)');
      expect(() => createExchange('0', '10000', {rate: new Big('-0.01')})).toThrow('must be within [0, 1)');
    });
  });

  describe('client order ids', () => {
    it('keeps the id an order was placed with', async () => {
      const exchange = createExchange('0', '1000');
      exchange.processCandle(createCandle({close: '100', open: '100'}));

      const order = await exchange.placeLimitOrder(pair, {
        clientOrderId: 'a-1',
        price: '90',
        side: OrderSide.BUY,
        size: '1',
      });

      expect(order.clientOrderId).toBe('a-1');
      expect((await exchange.getOpenOrders(pair))[0]?.clientOrderId, 'an order read back is recognisable by it').toBe(
        'a-1'
      );
    });

    it('refuses a second order under an id it has seen, even once the first has gone', async () => {
      const exchange = createExchange('0', '1000');
      exchange.processCandle(createCandle({close: '100', open: '100'}));
      const first = await exchange.placeLimitOrder(pair, {
        clientOrderId: 'a-1',
        price: '90',
        side: OrderSide.BUY,
        size: '1',
      });
      await exchange.cancelOrderById(pair, first.id);

      await expect(
        exchange.placeLimitOrder(pair, {clientOrderId: 'a-1', price: '90', side: OrderSide.BUY, size: '1'}),
        'a retried placement must not become a second order'
      ).rejects.toThrow('is taken');
    });

    it('answers what became of the order placed under an id', async () => {
      const exchange = createExchange('0', '1000');
      exchange.processCandle(createCandle({close: '100', open: '100'}));
      const placed = await exchange.placeMarketOrder(pair, {
        clientOrderId: 'a-1',
        side: OrderSide.BUY,
        size: '1',
        sizeInCounter: false,
      });

      expect((await exchange.findOrderByClientId(pair, 'a-1'))?.kind, 'placed and not yet filled').toBe('open');
      exchange.processCandle(createCandle({close: '100', open: '100', openTimeInISO: '2025-01-01T00:01:00.000Z'}));
      expect(await exchange.findOrderByClientId(pair, 'a-1'), 'its fills name this id').toEqual({
        filledSize: '1',
        kind: 'closed',
        orderId: placed.id,
      });
      expect(
        await exchange.findOrderByClientId(pair, 'never-sent'),
        'no order under an id is the one answer that makes placing it safe'
      ).toBeUndefined();
    });

    it('refuses to answer for an id that belongs to another instrument', async () => {
      const exchange = createExchange('0', '1000');
      exchange.processCandle(createCandle({close: '100', open: '100'}));
      await exchange.placeLimitOrder(pair, {clientOrderId: 'a-1', price: '90', side: OrderSide.BUY, size: '1'});

      await expect(
        exchange.findOrderByClientId(new TradingPair('SOL', 'USD'), 'a-1'),
        'a BTC order reported as SOL would reconcile the wrong position'
      ).rejects.toThrow('belongs to an order for BTC/USD');
    });

    it('refuses an empty id, which a venue would replace with one of its own', async () => {
      const exchange = createExchange('0', '1000');
      exchange.processCandle(createCandle({close: '100', open: '100'}));

      await expect(
        exchange.placeLimitOrder(pair, {clientOrderId: '', price: '90', side: OrderSide.BUY, size: '1'})
      ).rejects.toThrow('empty client order id');
    });

    it('leaves an id free when the order under it was refused', async () => {
      const exchange = createExchange('0', '10');
      exchange.processCandle(createCandle({close: '100', open: '100'}));

      await expect(
        exchange.placeLimitOrder(pair, {clientOrderId: 'a-1', price: '90', side: OrderSide.BUY, size: '1'})
      ).rejects.toThrow();
      exchange.processCandle(createCandle({close: '5', open: '5', openTimeInISO: '2025-01-01T00:01:00.000Z'}));

      await expect(
        exchange.placeLimitOrder(pair, {clientOrderId: 'a-1', price: '5', side: OrderSide.BUY, size: '1'})
      ).resolves.toMatchObject({clientOrderId: 'a-1'});
    });
  });

  describe('1-candle delay', () => {
    it('does not fill orders on the same candle they are placed', async () => {
      const exchange = createExchange('5', '0');

      // Process initial candle
      const candle1 = createCandle({close: '100', high: '110', low: '90', open: '100'});
      exchange.processCandle(candle1);

      // Place sell order — the current candle range would match, but it shouldn't
      await exchange.placeLimitOrder(pair, {
        price: '100',
        side: OrderSide.SELL,
        size: '1',
      });

      /*
       * The order was placed after processCandle, so it wasn't included in matching
       * Verify the order is still pending
       */
      expect(exchange.getPendingOrders()).toHaveLength(1);

      // Only fills on the NEXT candle
      const fills = exchange.processCandle(
        createCandle({close: '100', high: '100', low: '100', open: '100', openTimeInISO: '2025-01-01T00:01:00.000Z'})
      );

      expect(fills).toHaveLength(1);
    });
  });

  describe('watchOrders', () => {
    it('returns a unique topicId per subscription', async () => {
      const exchange = createExchange('0', '0');

      const first = await exchange.watchOrders();
      const second = await exchange.watchOrders();

      expect(first).not.toBe(second);
    });

    it('emits fills to subscribers on the returned topic', async () => {
      const exchange = createExchange('0', '10000');

      exchange.processCandle(createCandle({close: '100', open: '100'}));

      const topicId = await exchange.watchOrders();
      const received: Fill[] = [];
      exchange.on(topicId, (fill: Fill) => received.push(fill));

      await exchange.placeMarketOrder(pair, {side: OrderSide.BUY, size: '1', sizeInCounter: false});

      const fills = exchange.processCandle(
        createCandle({close: '110', open: '105', openTimeInISO: '2025-01-01T00:01:00.000Z'})
      );

      expect(received, 'subscriber receives exactly the fills returned by processCandle').toEqual(fills);
      expect(received[0]?.side).toBe(OrderSide.BUY);
    });

    it('stops emitting after unwatchOrders()', async () => {
      const exchange = createExchange('0', '10000');

      exchange.processCandle(createCandle({close: '100', open: '100'}));

      const topicId = await exchange.watchOrders();
      const received: Fill[] = [];
      exchange.on(topicId, (fill: Fill) => received.push(fill));
      exchange.unwatchOrders(topicId);

      await exchange.placeMarketOrder(pair, {side: OrderSide.BUY, size: '1', sizeInCounter: false});
      exchange.processCandle(createCandle({close: '110', open: '105', openTimeInISO: '2025-01-01T00:01:00.000Z'}));

      expect(received).toHaveLength(0);
    });
  });

  describe('watchCandles', () => {
    it('streams each candle to the subscribers of its own instrument, after matching orders on it', async () => {
      const exchange = createExchange('0', '10000');
      exchange.processCandle(createCandle({close: '100', open: '100'}));
      await exchange.placeMarketOrder(pair, {side: OrderSide.BUY, size: '1', sizeInCounter: false});

      const btc = await exchange.watchCandles(pair);
      const eth = await exchange.watchCandles(new TradingPair('ETH', 'USD'));
      const heard: {pending: number; topic: string}[] = [];
      for (const topic of [btc, eth]) {
        exchange.on(topic, () => heard.push({pending: exchange.getPendingOrders().length, topic}));
      }
      exchange.processCandle(createCandle({close: '110', open: '105', openTimeInISO: '2025-01-01T00:01:00.000Z'}));

      expect(heard, 'only the BTC subscriber hears the BTC candle, with the buy on it already filled').toEqual([
        {pending: 0, topic: btc},
      ]);
    });

    it('stops streaming after unwatchCandles()', async () => {
      const exchange = createExchange('0', '0');
      const topic = await exchange.watchCandles(pair);
      const heard: Candle[] = [];
      exchange.on(topic, (candle: Candle) => heard.push(candle));
      exchange.unwatchCandles(topic);

      exchange.processCandle(createCandle({close: '100', open: '100'}));

      expect(heard).toHaveLength(0);
    });
  });

  describe('lifecycle', () => {
    it('disconnect() removes order subscriptions', async () => {
      const exchange = createExchange('0', '10000');

      exchange.processCandle(createCandle({close: '100', open: '100'}));

      const topicId = await exchange.watchOrders();
      const received: Fill[] = [];
      exchange.on(topicId, (fill: Fill) => received.push(fill));

      exchange.disconnect();

      await exchange.placeMarketOrder(pair, {side: OrderSide.BUY, size: '1', sizeInCounter: false});
      exchange.processCandle(createCandle({close: '110', open: '105', openTimeInISO: '2025-01-01T00:01:00.000Z'}));

      expect(received, 'disconnect() should stop fill emissions').toHaveLength(0);
    });
  });
  describe('getProfitableExitPrice', () => {
    it('covers both legs and the requested profit', async () => {
      const exchange = createExchange('1', '0');

      const result = await exchange.getProfitableExitPrice(pair, {fee: '1.5', price: '100', size: '1'});

      expect(result.entryValue.toFixed(), 'the entry fee is part of what the exit has to return').toBe('101.5');
      expect(result.profit.gte(result.minProfit), 'the whole point is that the exit clears a profit').toBe(true);
      expect(result.exitSide, 'a long is closed by selling').toBe(OrderSide.SELL);
      expect(result.exitFee.gt(0), 'the exit leg costs something too').toBe(true);
    });

    it('prices a short exit as a ceiling to buy back below', async () => {
      const exchange = createExchange('1', '0');

      const long = await exchange.getProfitableExitPrice(pair, {
        fee: '1.5',
        price: '100',
        side: OrderSide.BUY,
        size: '1',
      });
      const short = await exchange.getProfitableExitPrice(pair, {
        fee: '1.5',
        price: '100',
        side: OrderSide.SELL,
        size: '1',
      });

      expect(short.exitSide, 'a short is closed by buying back').toBe(OrderSide.BUY);
      expect(
        short.price.lt(new Big('100')),
        'a short profits by buying back cheaper, so its target sits below the entry while a long sits above'
      ).toBe(true);
      expect(long.price.gt(new Big('100'))).toBe(true);
      expect(short.profit.gte(short.minProfit), 'the ceiling still has to clear the requested profit').toBe(true);
    });

    it('takes the direction from the fill rather than assuming long', async () => {
      const exchange = createExchange('5', '10000');
      exchange.processCandle(createCandle({close: '100', open: '100'}));
      const order = await exchange.placeMarketOrder(pair, {side: OrderSide.SELL, size: '1', sizeInCounter: false});
      exchange.processCandle(createCandle({close: '100', open: '100', openTimeInISO: '2025-01-01T00:01:00.000Z'}));

      const result = await exchange.getProfitableExitPrice(pair, {orderId: order.id});

      expect(result.entrySide, 'the fill says this position was sold into, not bought').toBe(OrderSide.SELL);
      expect(
        result.price.lt(new Big('100')),
        'reading the fill as a purchase would push the target above the entry and guarantee a loss'
      ).toBe(true);
    });

    it('refuses a short whose exit fee alone exceeds what it took in', async () => {
      const exchange = createExchange('1', '0');

      await expect(
        exchange.getProfitableExitPrice(pair, {price: '0.02', side: OrderSide.SELL, size: '1'}),
        'without this the iteration converges on a price at or below zero and returns it as an answer'
      ).rejects.toThrow(/impossible|cannot be placed|at or below zero/);
    });

    it('refuses a short it cannot close profitably', async () => {
      const exchange = createExchange('1', '0');

      await expect(
        exchange.getProfitableExitPrice(pair, {price: '1', side: OrderSide.SELL, size: '1'}, {minProfit: '100'}),
        'a short that took in 1 cannot yield 100 of profit at any non-negative price'
      ).rejects.toThrow(/at or below zero/);
    });
    it('defaults to one cent, the smallest amount a currency can express', async () => {
      const exchange = createExchange('1', '0');

      const result = await exchange.getProfitableExitPrice(pair, {price: '100', size: '1'});

      expect(result.minProfit.toFixed()).toBe('0.01');
    });

    it('returns a price that lands on the instrument tick', async () => {
      const exchange = createExchange('1', '0');

      const result = await exchange.getProfitableExitPrice(pair, {fee: '0.37', price: '7.77', size: '3'});

      expect(
        result.price.mod(new Big(TestExchangeMock.TEST_TRADING_RULES.counter_increment)).toFixed(),
        'a price off the tick cannot be placed, and rounding down would give away the profit'
      ).toBe('0');
      expect(result.profit.gte(result.minProfit), 'rounding up must never dip below the target').toBe(true);
    });

    it('scales the target with the profit asked for', async () => {
      const exchange = createExchange('1', '0');

      const cheap = await exchange.getProfitableExitPrice(pair, {price: '100', size: '1'});
      const rich = await exchange.getProfitableExitPrice(pair, {price: '100', size: '1'}, {minProfit: '10'});

      expect(rich.price.gt(cheap.price)).toBe(true);
      expect(rich.profit.gte(new Big('10'))).toBe(true);
    });

    it('refuses a position it cannot price', async () => {
      const exchange = createExchange('1', '0');

      await expect(exchange.getProfitableExitPrice(pair, {price: '100', size: '0'})).rejects.toThrow(
        /Cannot price an exit/
      );
    });

    it('explains an order id it cannot find rather than guessing a basis', async () => {
      const exchange = createExchange('1', '0');

      await expect(exchange.getProfitableExitPrice(pair, {orderId: 'nope'})).rejects.toThrow(/No fill found for order/);
    });

    it('reads the cost basis from a filled order', async () => {
      const exchange = createExchange('0', '10000');
      exchange.processCandle(createCandle({close: '100', open: '100'}));
      const order = await exchange.placeMarketOrder(pair, {side: OrderSide.BUY, size: '1', sizeInCounter: false});
      exchange.processCandle(createCandle({close: '100', open: '100', openTimeInISO: '2025-01-01T00:01:00.000Z'}));

      const fill = await exchange.getFillByOrderId(pair, order.id);

      if (!fill) {
        throw new Error('The order did not fill, so there is no cost basis to read.');
      }

      const result = await exchange.getProfitableExitPrice(pair, {orderId: order.id});

      expect(result.entryFee.toFixed(), 'the fee actually charged on the entry, not an estimate').toBe(
        new Big(fill.fee).toFixed()
      );
      expect(result.price.gt(new Big(fill.price)), 'the exit has to beat the entry by both legs of cost').toBe(true);
    });
  });
});
