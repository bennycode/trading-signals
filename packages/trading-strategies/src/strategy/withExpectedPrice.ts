import type Big from 'big.js';
import type {OrderAdvice} from '../trader/index.js';

/**
 * A market buy of a quantity names no price, so the router could not hold its cost back from other
 * strategies. It keeps its quantity, which is all a venue without cash-sized orders like Trading212
 * accepts, and carries the latest close as the price its cost is held at.
 */
export function withExpectedPrice(advice: OrderAdvice, close: Big): OrderAdvice {
  if (advice.type !== 'MARKET' || advice.side !== 'BUY' || advice.amountIn !== 'base') {
    return advice;
  }
  return {...advice, expectedPrice: advice.expectedPrice ?? close};
}
