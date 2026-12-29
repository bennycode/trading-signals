import {type Candle, TradingPair} from '@typedtrader/exchange';
import type {BacktestResult} from '../backtest/BacktestResult.js';

type BacktestRun = {firstCandle: Candle; lastCandle: Candle; strategy: string};

export function printBacktestResult(result: BacktestResult, {firstCandle, lastCandle, strategy}: BacktestRun): void {
  const {performance} = result;
  const {counter} = firstCandle;

  console.log('');
  console.log('=== BACKTEST RESULTS ===');
  console.log(`Strategy:        ${strategy}`);
  console.log(`Pair:            ${new TradingPair(firstCandle.base, counter).asString('/')}`);
  console.log(`Period:          ${firstCandle.openTimeInISO.slice(0, 10)} → ${lastCandle.openTimeInISO.slice(0, 10)}`);
  console.log(`Candles:         ${result.totalCandles}`);
  console.log(`Trades:          ${performance.totalTrades}`);
  console.log(`Win Rate:        ${performance.winRate.toFixed(1)}%`);
  console.log(`Return:          ${performance.returnPercentage.toFixed(2)}%`);
  console.log(`Buy & Hold:      ${performance.buyAndHoldReturnPercentage.toFixed(2)}%`);
  console.log(`P&L:             ${result.profitOrLoss.toFixed(2)} ${counter}`);
  console.log(`Fees:            ${result.totalFees.toFixed(2)} ${counter}`);
  console.log(`Max Win Streak:  ${performance.maxWinStreak}`);
  console.log(`Max Loss Streak: ${performance.maxLossStreak}`);
  console.log(
    `Portfolio:       ${performance.initialPortfolioValue.toFixed(2)} → ${performance.finalPortfolioValue.toFixed(2)} ${counter}`
  );
  for (const failure of result.failures) {
    console.warn(`Failed decision at ${failure.openTimeInISO}: ${failure.reason}`);
  }
  for (const skipped of result.skippedAdvices) {
    console.warn(`Run ended at ${skipped.openTimeInISO}, order refused: ${skipped.reason}`);
  }
}
