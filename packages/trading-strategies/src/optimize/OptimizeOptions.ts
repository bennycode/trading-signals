import type {BrokerMock, Candle, TradingPair} from '@typedtrader/exchange';
import type {z} from 'zod';
import type {BacktestPerformanceSummary, BacktestResult} from '../backtest/BacktestResult.js';
import type {StrategyConstructor} from '../engine/defineStrategy.js';
import type {SearchSpec} from './searchSpace.js';

export type FitnessMetric = keyof Pick<
  BacktestPerformanceSummary,
  'maxDrawdownPercentage' | 'returnPercentage' | 'sharpeRatio' | 'sortinoRatio'
>;

export interface OptimizeOptions<Schema extends z.ZodType<Record<string, unknown>>> {
  /** Settings every candidate shares. The searched settings are laid over them. */
  base?: Partial<z.input<Schema>>;
  /** In chronological order. The first part trains the search, the rest validates its winners. */
  candles: readonly Candle[];
  /**
   * Called once per run. A broker mock changes the balance map it is given, so build a new map on
   * every call. For a strategy that warms up on past bars, serve it `candles` and the ones before
   * them with {@link marketDataFrom}. Without the earlier ones, training starts cold.
   */
  createBroker: () => BrokerMock;
  fitness: FitnessMetric;
  /** A search with more candidates than this is refused before anything runs. Defaults to 1000. */
  maxCombinations?: number;
  method?: {kind: 'grid'} | {kind: 'random'; samples: number; seed: number};
  search: SearchSpec<z.input<Schema>>;
  strategy: StrategyConstructor<Schema>;
  /** How many of the best training candidates run again on the validation window. Defaults to 5. */
  topCandidates?: number;
  tradingPair: TradingPair;
  /** Share of the candles the search trains on. Defaults to 0.8. */
  trainingShare?: number;
}

export interface CandidateRun {
  /** `null` if a decision failed or the metric is undefined. */
  fitness: number | null;
  result: BacktestResult;
  /** Why a refused order ended the run before its last candle, so its fitness covers only part of the window. */
  stoppedBy: string | null;
}

export interface Candidate<Settings> {
  config: Settings;
  training: CandidateRun;
}

export interface OptimizationResult<Settings> {
  /** Training runs with a failed decision or cut short by a refused order: they did not trade the whole window. */
  excluded: Candidate<Settings>[];
  /** Best training fitness first. A run without fills never draws down, so check `result.trades` too. */
  ranking: Candidate<Settings>[];
  /** Invalid combinations, and duplicates after the schema applies defaults and transforms. */
  skipped: {config: Record<string, unknown>; reason: string}[];
  /** The top of the ranking run again on candles the search never saw, to expose configs fitted to noise. */
  validated: (Candidate<Settings> & {validation: CandidateRun})[];
}
