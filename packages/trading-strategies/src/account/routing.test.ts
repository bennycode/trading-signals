import {describe, expect, it} from 'vitest';
import {OrderSide, OrderType} from '@typedtrader/exchange';
import {OrderSizeBelowMinimumError} from '../trader/OrderSizeBelowMinimumError.js';
import {AllAvailableAmount} from '../trader/TradingSessionTypes.js';
import {canWaitFor} from './routing.js';

const belowMinimum = new OrderSizeBelowMinimumError({
  amountIn: 'base',
  minimumSize: '1',
  side: OrderSide.BUY,
  size: '0.5',
});

describe('canWaitFor', () => {
  it('does not wait for a fixed quantity to buy that is below the minimum, since no cash will lift it', () => {
    const advice = {amount: '0.5', amountIn: 'base', price: '100', side: OrderSide.BUY, type: OrderType.LIMIT} as const;

    expect(canWaitFor(belowMinimum, advice)).toBe(false);
  });

  it('waits for a buy of all the cash there is, which more cash or a lower price lifts', () => {
    const advice = {
      amount: AllAvailableAmount,
      amountIn: 'base',
      price: '100',
      side: OrderSide.BUY,
      type: OrderType.LIMIT,
    } as const;

    expect(canWaitFor(belowMinimum, advice)).toBe(true);
  });

  it('waits for a buy sized in cash, which more cash lifts above the minimum', () => {
    const advice = {amount: '50', amountIn: 'counter', side: OrderSide.BUY, type: OrderType.MARKET} as const;

    expect(canWaitFor(belowMinimum, advice)).toBe(true);
  });

  it('waits for a sell below the minimum, which a larger position lifts', () => {
    const advice = {
      amount: '0.5',
      amountIn: 'base',
      price: '100',
      side: OrderSide.SELL,
      type: OrderType.LIMIT,
    } as const;

    expect(canWaitFor(belowMinimum, advice)).toBe(true);
  });
});
