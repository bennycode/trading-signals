import type {BacktestPerformanceSummary, BacktestResult} from '../backtest/BacktestResult.js';

/** The figures of a backtest a search can rank its candidates by. */
export type FitnessMetric = keyof Pick<
  BacktestPerformanceSummary,
  'maxDrawdownPercentage' | 'returnPercentage' | 'sharpeRatio' | 'sortinoRatio'
>;

export function fitnessOf(result: BacktestResult, metric: FitnessMetric): number | null {
  const value = result.performance[metric];
  return value === null ? null : value.toNumber();
}

/**
 * Sorts scores best first. A drawdown is a loss, so the smaller one wins; every other metric wins
 * by being larger. A ratio left without anything to divide by (`null`) measured nothing, so it
 * ranks below every score that did.
 */
export function compareFitness(metric: FitnessMetric, one: number | null, other: number | null): number {
  if (one === null || other === null) {
    return Number(one === null) - Number(other === null);
  }
  return metric === 'maxDrawdownPercentage' ? one - other : other - one;
}
