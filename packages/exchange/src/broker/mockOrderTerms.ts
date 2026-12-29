import assert from 'node:assert';
import Big from 'big.js';
import {OrderSide, OrderType, type OrderOptions, type TradingRules} from './Broker.js';
import {applyNotionalTradingRules, applyTradingRules, roundDownToIncrement} from './brokerMockPricing.js';
import type {TradingPair} from './TradingPair.js';

type FeeRateOf = (orderType: OrderType) => Big;

/** What an order comes down to once the venue's rules are applied, and what it puts on hold. */
export interface MockOrderTerms {
  hold: {amount: Big; currency: string};
  limitPrice: Big | undefined;
  size: Big;
  stopPrice: Big | undefined;
}

export function assertSimulated(options: OrderOptions): void {
  /*
   * A stop-limit can trigger and then not fill, and a bar's high and low cannot say whether its
   * limit was reached before or after the trigger. Accepting one would hand a backtest fills the
   * simulation cannot check.
   */
  if (options.type === OrderType.STOP_LIMIT) {
    throw new Error(`${options.type} orders are not simulated yet.`);
  }
  /*
   * A stop buy fills above its trigger whenever the market gaps, so the cash it reserved need not
   * cover it, and settling the difference would lend the backtest money. Only the protective sell
   * is placed by any strategy, so that is the only stop simulated.
   */
  if (options.type === OrderType.STOP && options.side === OrderSide.BUY) {
    throw new Error('Stop buy orders are not simulated yet.');
  }
}

function validatedSize(options: OrderOptions, rules: TradingRules, price: Big | undefined, feeRateOf: FeeRateOf) {
  if (options.type === OrderType.MARKET && options.sizeInCounter) {
    assert.ok(options.side === OrderSide.BUY, 'BrokerMock only supports counter-sized (notional) MARKET BUY orders');
    const estimate = price?.gt(0) ? {feeRate: feeRateOf(OrderType.MARKET), price} : undefined;
    return applyNotionalTradingRules(new Big(options.size), rules, estimate);
  }
  const validated = applyTradingRules(new Big(options.size), options, rules);
  assert.ok(validated, `Order size "${options.size}" violates the trading rules`);
  return validated;
}

/** Counter amount a BUY puts on hold: the estimated cost plus fee, or the notional spend as-is. */
function counterToHold(options: OrderOptions, size: Big, price: Big | undefined, feeRateOf: FeeRateOf) {
  if (options.type === OrderType.MARKET && options.sizeInCounter) {
    // Notional market order: the size IS the full counter spend, fee included.
    return size;
  }
  // Market orders hold best-effort, at the instrument's last close when one is known.
  const cost = size.mul(price ?? new Big(0));
  return cost.plus(cost.mul(feeRateOf(options.type)));
}

export function mockOrderTerms(
  pair: TradingPair,
  options: OrderOptions,
  rules: TradingRules,
  lastClose: Big | undefined,
  feeRateOf: FeeRateOf
): MockOrderTerms {
  const increment = new Big(rules.counter_increment);
  const limitPrice =
    options.type === OrderType.LIMIT ? roundDownToIncrement(new Big(options.price), increment) : undefined;
  const stopPrice =
    options.type === OrderType.STOP ? roundDownToIncrement(new Big(options.stopPrice), increment) : undefined;
  // Checked first: a price of zero would also fail the size rules, with a message that hides why.
  for (const price of [limitPrice, stopPrice]) {
    assert.ok(price === undefined || price.gt(0), `Price "${price?.toFixed()}" rounds to zero or below`);
  }
  const size = validatedSize(options, rules, lastClose, feeRateOf);
  // A venue refuses a sell stop the market has already traded through, rather than resting it.
  assert.ok(
    !stopPrice || !lastClose || stopPrice.lt(lastClose),
    `Stop price "${stopPrice?.toFixed()}" is not below the last price "${lastClose?.toFixed()}"`
  );
  const price = limitPrice ?? stopPrice ?? lastClose;
  const hold =
    options.side === OrderSide.BUY
      ? {amount: counterToHold(options, size, price, feeRateOf), currency: pair.counter}
      : {amount: size, currency: pair.base};

  return {hold, limitPrice, size, stopPrice};
}
