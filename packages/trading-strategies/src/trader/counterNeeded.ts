import Big from 'big.js';
import {OrderSide, OrderType} from '@typedtrader/exchange';
import type {ExchangeAvailableBalance, FeeRate, TradingRules} from '@typedtrader/exchange';
import type {OrderAdvice} from './TradingSessionTypes.js';
import {applyPrecision} from './applyPrecision.js';
import {resolveBaseOrderSize, resolveMarketOrderSize} from './resolveOrderSize.js';

export function counterNeeded(
  advice: OrderAdvice,
  balances: ExchangeAvailableBalance,
  {feeRates, tradingRules}: {feeRates: FeeRate; tradingRules: TradingRules}
): Big {
  if (advice.side === OrderSide.SELL) {
    return new Big(0);
  }
  if (advice.type === OrderType.MARKET) {
    const resolved = resolveMarketOrderSize(advice, balances, tradingRules);
    if (resolved.sizeInCounter) {
      return resolved.size;
    }
    if ('expectedPrice' in advice && advice.expectedPrice !== undefined) {
      const cost = resolved.size.mul(advice.expectedPrice);
      return cost.plus(cost.mul(feeRates[OrderType.MARKET]));
    }
    return balances.counter;
  }
  const price = applyPrecision(new Big(advice.price), tradingRules.counter_increment);
  // A price that rounds to nothing is refused when placed; sizing against it would divide by zero.
  if (price.lte(0)) {
    return new Big(0);
  }
  const cost = resolveBaseOrderSize(advice, balances, {
    feeRates,
    price,
    tradingRules,
  }).size.mul(price);
  return cost.plus(cost.mul(feeRates[OrderType.LIMIT]));
}
