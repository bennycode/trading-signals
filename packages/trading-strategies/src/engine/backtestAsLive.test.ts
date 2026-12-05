import {describe, expect, it} from 'vitest';
import {OrderSide, OrderType} from '@typedtrader/exchange';
import type {CandleStrategy} from '../account/AccountRuntime.js';
import {backtest, flatCandles, flatWithCash} from './testing.js';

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

    await backtest(flaky, flatCandles(5, '100'), flatWithCash);

    expect(decided, 'every candle is decided on').toBe(5);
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
});
