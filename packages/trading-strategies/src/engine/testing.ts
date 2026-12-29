import Big from 'big.js';
import {ONE_MINUTE_IN_MS} from '@typedtrader/exchange';
import type {Candle, OrderSide} from '@typedtrader/exchange';
import {BacktestExecutor} from '../backtest/BacktestExecutor.js';
import type {BacktestConfig} from '../backtest/BacktestConfig.js';
import type {BacktestResult} from '../backtest/BacktestResult.js';
import type {CandleStrategy} from '../account/AccountStrategy.js';
import {tradingPair} from './testCandles.js';
import {type Balances, createBroker} from './testBroker.js';

export {ONE_MINUTE_IN_MS};

export async function backtest(
  strategy: CandleStrategy,
  candles: Candle[],
  balances: Balances,
  history: Candle[] = []
): Promise<BacktestResult> {
  const config: BacktestConfig = {broker: createBroker(balances, history), candles, strategy, tradingPair};
  return new BacktestExecutor(config).execute();
}

/**
 * The arguments a mock was called with, failing loudly when that call never happened. Reading
 * `mock.calls[0]` directly hands back a possibly-missing tuple, which a test then destructures
 * into values that silently read as `undefined`.
 */
export function callArgs<Args extends unknown[]>(mock: {mock: {calls: Args[]}}, index = 0): Args {
  const call = mock.mock.calls[index];
  if (!call) {
    throw new Error(`Expected call #${index + 1}, but the mock was called ${mock.mock.calls.length} time(s)`);
  }
  return call;
}

/** Trades reduced to what a trader would compare: direction, size and price, in order. */
export function tradeLog(result: BacktestResult): string[] {
  return result.trades.map(trade => `${trade.side} ${trade.size.toFixed()} @ ${trade.price.toFixed()}`);
}

/** What a run of a strategy comes to, whichever path ran it. */
export type RunOutcome = {
  readonly finalBaseBalance: Big;
  readonly finalCounterBalance: Big;
  readonly trades: readonly {readonly price: Big; readonly side: OrderSide; readonly size: Big}[];
};

/**
 * A run reduced to what a trader would compare: each trade, and what is held at the end. Numbers
 * are cut to eight significant digits, so a different but equal representation cannot change it.
 */
export function summary(run: RunOutcome): string {
  const shown = (value: Big) => (value.eq(0) ? '0' : value.prec(8, Big.roundHalfUp).toFixed());
  return [
    ...run.trades.map(trade => `${trade.side} ${shown(trade.size)} @ ${shown(trade.price)}`),
    `end: ${shown(run.finalCounterBalance)} ${tradingPair.counter}, ${shown(run.finalBaseBalance)} ${tradingPair.base}`,
  ].join('\n');
}
