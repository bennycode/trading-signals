import Big from 'big.js';
import {ONE_MINUTE_IN_MS, type Candle, type TradingPair} from '@typedtrader/exchange';
import type {AccountRuntime} from '../account/AccountRuntime.js';
import type {AdviceTracker} from './AdviceTracker.js';
import type {BacktestConfig} from './BacktestConfig.js';
import type {BacktestSkippedAdvice, BacktestTrade} from './BacktestResult.js';
import {portfolioValue} from './portfolioValue.js';

/** The name the strategy runs under on the simulated account. */
export const BACKTEST_RUN_ID = 'backtest';

export async function replayCandles(
  candles: readonly Candle[],
  run: {
    advices: AdviceTracker;
    broker: BacktestConfig['broker'];
    clock: {now: number};
    equityCurve: Big[];
    runtime: AccountRuntime;
    skippedAdvices: readonly BacktestSkippedAdvice[];
    trades: BacktestTrade[];
    tradingPair: TradingPair;
  }
): Promise<void> {
  const {advices, broker, clock, equityCurve, runtime, skippedAdvices, trades, tradingPair} = run;
  for (const candle of candles) {
    clock.now = candle.openTimeInMillis;
    /*
     * Labelled with the pair being traded: a market-data feed can name the instrument differently
     * from the broker (Trading212's AAPL_US_EQ is AAPL to the feed), and the broker only matches
     * orders against, and streams, candles of their own pair. Strategies decide on one-minute
     * candles, so an hourly or daily one is handed to them as one step of that length.
     */
    const fills = broker.processCandle({
      ...candle,
      base: tradingPair.base,
      counter: tradingPair.counter,
      sizeInMillis: ONE_MINUTE_IN_MS,
    });
    for (const fill of fills) {
      trades.push(advices.trade(fill));
    }
    // The run decides in turns; its turn settling means the candle and the fills before it are done.
    await runtime.settled(BACKTEST_RUN_ID);
    equityCurve.push(await portfolioValue(broker, tradingPair, new Big(candle.close)));
    /*
     * A live monitor stops a strategy whose order was refused for good. Trading on past that point
     * would measure a run that never happens.
     */
    if (skippedAdvices.length > 0) {
      break;
    }
  }
}
