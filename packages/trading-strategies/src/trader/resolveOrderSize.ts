import Big from 'big.js';
import {OrderSide, OrderType} from '@typedtrader/exchange';
import type {ExchangeAvailableBalance, FeeRate, TradingRules} from '@typedtrader/exchange';
import {OrderSizeBelowMinimumError} from './OrderSizeBelowMinimumError.js';
import {AllAvailableAmount} from './TradingSessionTypes.js';
import type {OrderAdvice} from './TradingSessionTypes.js';
import {applyPrecision} from './applyPrecision.js';

export interface ResolvedOrderSize {
  size: Big;
  sizeInCounter: boolean;
  minimumSize: string;
}

/** Limit and stop advice are always sized in base currency, which their advice types enforce. */
export function resolveBaseOrderSize(
  advice: Extract<OrderAdvice, {type: 'LIMIT' | 'STOP'}>,
  balances: ExchangeAvailableBalance,
  {feeRates, price, tradingRules}: {feeRates: FeeRate; price: Big; tradingRules: TradingRules}
): ResolvedOrderSize {
  const {base_increment, base_min_size} = tradingRules;

  let amount: Big;

  if (advice.amount === AllAvailableAmount) {
    if (advice.side === OrderSide.BUY) {
      /*
       * Fees are charged on top of the notional, so spending the full counter balance on
       * the order itself would leave nothing for the fee and get the order rejected.
       */
      const netSpend = balances.counter.div(new Big(1).plus(feeRates[OrderType.LIMIT]));
      amount = netSpend.div(price);
    } else {
      amount = balances.base;
    }
  } else if (advice.side === OrderSide.SELL) {
    // Never offer more than we hold: a sell above the balance is a guaranteed rejection.
    const requested = new Big(advice.amount);
    amount = requested.gt(balances.base) ? balances.base : requested;
  } else {
    amount = new Big(advice.amount);
  }

  return {
    minimumSize: base_min_size,
    size: applyPrecision(amount, base_increment),
    sizeInCounter: false,
  };
}

export function resolveMarketOrderSize(
  advice: Extract<OrderAdvice, {type: 'MARKET'}>,
  balances: ExchangeAvailableBalance,
  tradingRules: TradingRules
): ResolvedOrderSize {
  const {base_increment, base_min_size, counter_increment, counter_min_size} = tradingRules;

  if (advice.side === OrderSide.BUY && advice.amountIn === 'counter') {
    // Notional buy: the broker converts at the actual fill price, so no price estimate is needed here.
    const requested = advice.amount === AllAvailableAmount ? balances.counter : new Big(advice.amount);
    const amount = requested.gt(balances.counter) ? balances.counter : requested;
    return {
      minimumSize: counter_min_size,
      size: applyPrecision(amount, counter_increment),
      sizeInCounter: true,
    };
  }

  if (advice.side === OrderSide.BUY) {
    // BUY in base: the amount is always explicit (enforced by MarketBuyBaseAdvice).
    return {
      minimumSize: base_min_size,
      size: applyPrecision(new Big(advice.amount), base_increment),
      sizeInCounter: false,
    };
  }

  // SELL
  if (advice.amount === AllAvailableAmount) {
    // "Sell everything" always means the full base holding, even when the advice is denominated in counter.
    return {
      minimumSize: base_min_size,
      size: applyPrecision(balances.base, base_increment),
      sizeInCounter: false,
    };
  }

  if (advice.amountIn === 'counter') {
    // Notional sell: the broker sells however much base is needed to receive this counter amount.
    return {
      minimumSize: counter_min_size,
      size: applyPrecision(new Big(advice.amount), counter_increment),
      sizeInCounter: true,
    };
  }

  const requested = new Big(advice.amount);
  const amount = requested.gt(balances.base) ? balances.base : requested;
  return {
    minimumSize: base_min_size,
    size: applyPrecision(amount, base_increment),
    sizeInCounter: false,
  };
}

export function checkMinimumSize(advice: OrderAdvice, resolved: ResolvedOrderSize): OrderSizeBelowMinimumError | null {
  if (resolved.size.lt(resolved.minimumSize)) {
    return new OrderSizeBelowMinimumError({
      amountIn: advice.amountIn,
      minimumSize: resolved.minimumSize,
      side: advice.side,
      size: resolved.size.toFixed(),
    });
  }
  return null;
}
