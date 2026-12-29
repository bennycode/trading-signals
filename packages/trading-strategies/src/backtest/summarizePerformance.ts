import Big from 'big.js';
import type {Candle} from '@typedtrader/exchange';
import type {BacktestPerformanceSummary, BacktestTrade} from './BacktestResult.js';
import {PerformanceCalculator} from './PerformanceCalculator.js';

interface PerformanceSummaryConfig {
  candles: Candle[];
  /** Portfolio value at the initial open, followed by one entry per processed candle. */
  equityCurve: readonly Big[];
  finalPortfolioValue: Big;
  initialPortfolioValue: Big;
  trades: BacktestTrade[];
}

export function summarizePerformance({
  candles,
  equityCurve,
  finalPortfolioValue,
  initialPortfolioValue,
  trades,
}: PerformanceSummaryConfig): BacktestPerformanceSummary {
  const returnPercentage = initialPortfolioValue.gt(0)
    ? finalPortfolioValue.minus(initialPortfolioValue).div(initialPortfolioValue).mul(100)
    : new Big(0);

  const winRate = PerformanceCalculator.calculateWinRate(trades);
  const buyAndHoldReturnPercentage = PerformanceCalculator.calculateBuyAndHoldReturn(candles);
  const maxDrawdownPercentage = PerformanceCalculator.calculateMaxDrawdown(equityCurve);
  const sharpeRatio = PerformanceCalculator.calculateSharpeRatio(equityCurve);
  const sortinoRatio = PerformanceCalculator.calculateSortinoRatio(equityCurve);
  const {maxLossStreak, maxWinStreak} = PerformanceCalculator.calculateStreaks(trades);

  return {
    buyAndHoldReturnPercentage,
    finalPortfolioValue,
    initialPortfolioValue,
    maxDrawdownPercentage,
    maxLossStreak,
    maxWinStreak,
    returnPercentage,
    sharpeRatio,
    sortinoRatio,
    totalTrades: trades.length,
    winRate,
  };
}
