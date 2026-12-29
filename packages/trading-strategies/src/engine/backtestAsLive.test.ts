import {describe, expect, it} from 'vitest';
import {AlpacaBrokerMock, OrderSide, OrderType, TradingPair} from '@typedtrader/exchange';
import type {CandleStrategy} from '../account/AccountStrategy.js';
import {backtest} from './testing.js';
import {createBroker, flatWithCash} from './testBroker.js';
import {flatCandles, tradingPair} from './testCandles.js';
import Big from 'big.js';
import {BacktestExecutor} from '../backtest/BacktestExecutor.js';

describe('a backtest, run as a live session', () => {
  it('stops at an order refused for good, as the live monitor stops the strategy', async () => {
    let decided = 0;
    // A market buy of shares that names no price, which the router refuses.
    const refused: CandleStrategy = {
      decide: async ({pair}) => {
        decided++;
        return [
          {
            orders: [
              {advice: {amount: '1', amountIn: 'base', side: OrderSide.BUY, type: OrderType.MARKET}, slot: 'order'},
            ],
            pair,
          },
        ];
      },
    };

    await backtest(refused, flatCandles(5, '100'), flatWithCash);

    expect(decided, 'nothing after the refusal').toBe(1);
  });

  it('keeps going after a decision that failed, as the live monitor keeps the strategy running', async () => {
    let decided = 0;
    const flaky: CandleStrategy = {
      decide: async () => {
        decided++;
        if (decided === 1) {
          throw new Error('no data yet');
        }
        return [];
      },
    };

    const result = await backtest(flaky, flatCandles(5, '100'), flatWithCash);

    expect(decided, 'every candle is decided on').toBe(5);
    expect(result.failures, 'the failure is reported, so it is not mistaken for a strategy waiting').toEqual([
      {openTimeInISO: '1970-01-01T00:00:00.000Z', reason: 'no data yet'},
    ]);
  });

  it('decides at the time of each candle, as a live strategy decides at the time it is', async () => {
    const seen: number[] = [];
    const clocked: CandleStrategy = {
      decide: async ({candle, now}) => {
        seen.push(now - candle.openTimeInMillis);
        return [];
      },
    };

    await backtest(clocked, flatCandles(3, '100'), flatWithCash);

    expect(seen, 'the clock stands at each candle as it is decided on').toEqual([0, 0, 0]);
  });

  it('hands a strategy the history of any pair it asks for, as live', async () => {
    const sizes: number[] = [];
    const reader: CandleStrategy = {
      decide: async ({market, pair}) => {
        const history = await market.getRecentCandlesForPairs([pair], 5, 60_000);
        sizes.push(history.get(pair.asString('/'))?.length ?? -1);
        return [];
      },
    };
    const history = flatCandles(5, '90');

    await backtest(reader, flatCandles(1, '100', 5 * 60_000), flatWithCash, history);

    expect(sizes, 'the five minutes before the first candle').toEqual([5]);
  });

  it('lets go of the broker when the strategy cannot start', async () => {
    const broker = createBroker(flatWithCash);
    const broken: CandleStrategy = {
      decide: async () => [],
      init: async () => {
        throw new Error('no warm-up');
      },
    };

    await expect(
      new BacktestExecutor({broker, candles: flatCandles(2, '100'), strategy: broken, tradingPair}).execute()
    ).rejects.toThrow('no warm-up');

    expect(broker.eventNames(), 'no subscription is left on the broker').toEqual([]);
  });

  it('leaves out a pair whose history cannot be read and keeps the others, as live', async () => {
    const eth = new TradingPair('ETH', 'USDT');
    const history = flatCandles(5, '90');
    const broker = new AlpacaBrokerMock({
      balances: new Map([['USDT', {available: new Big(1000), hold: new Big(0)}]]),
      marketData: {
        getCandles: async pair => {
          if (pair.base === eth.base) {
            throw new Error('no such instrument');
          }
          return history;
        },
      },
    });
    const read: string[][] = [];
    const reader: CandleStrategy = {
      decide: async ({market, pair}) => {
        read.push([...(await market.getRecentCandlesForPairs([eth, pair], 5, 60_000)).keys()]);
        return [];
      },
    };

    await new BacktestExecutor({
      broker,
      candles: flatCandles(1, '100', 5 * 60_000),
      strategy: reader,
      tradingPair,
    }).execute();

    expect(read).toEqual([['BTC/USDT']]);
  });
});
