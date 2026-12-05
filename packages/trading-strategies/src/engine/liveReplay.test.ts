import {describe, expect, it} from 'vitest';
import {OrderSide, OrderType} from '@typedtrader/exchange';
import type {CandleStrategy} from '../account/AccountRuntime.js';
import {flatCandles, flatWithCash, liveReplay} from './testing.js';

describe('liveReplay', () => {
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

    await liveReplay(refused, flatCandles(5, '100'), flatWithCash);

    expect(decided, 'nothing after the refusal').toBe(1);
  });
});
