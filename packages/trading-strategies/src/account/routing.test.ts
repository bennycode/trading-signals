import {describe, expect, it} from 'vitest';
import {OrderSide} from '@typedtrader/exchange';
import {OrderSizeBelowMinimumError} from '../trader/OrderSizeBelowMinimumError.js';
import {canWaitFor} from './routing.js';

const belowMinimum = (side: OrderSide, amountIn: 'base' | 'counter') =>
  new OrderSizeBelowMinimumError({amountIn, minimumSize: '1', side, size: '0.5'});

describe('canWaitFor', () => {
  it('does not wait for a fixed quantity to buy that is below the minimum, since no cash will lift it', () => {
    expect(canWaitFor(belowMinimum(OrderSide.BUY, 'base'))).toBe(false);
  });

  it('waits for a buy sized in cash, which more cash lifts above the minimum', () => {
    expect(canWaitFor(belowMinimum(OrderSide.BUY, 'counter'))).toBe(true);
  });

  it('waits for a sell below the minimum, which a larger position lifts', () => {
    expect(canWaitFor(belowMinimum(OrderSide.SELL, 'base'))).toBe(true);
  });
});
