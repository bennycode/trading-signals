import Big from 'big.js';
import type {Balance, BrokerMock, Candle, TradingPair} from '@typedtrader/exchange';
import type {z} from 'zod';
import {BacktestExecutor} from '../backtest/BacktestExecutor.js';
import type {BacktestResult} from '../backtest/BacktestResult.js';
import type {StrategyConstructor} from '../engine/defineStrategy.js';
import {compareFitness, fitnessOf, type FitnessMetric} from './fitness.js';
import {canonical, deriveParameterSpace, type Dimension, type SearchSpec} from './parameterSpace.js';
import {countCombinations, gridSearch, randomSearch, type Candidate} from './searchCandidates.js';

export type SearchMethod = {kind: 'grid'} | {kind: 'random'; samples: number; seed: number};

type ConfigSchema = z.ZodType<Record<string, unknown>>;

export interface OptimizeOptions<Schema extends ConfigSchema> {
  /** Settings every candidate shares. The searched settings are laid over them. */
  base?: Partial<z.input<Schema>>;
  /** In chronological order. The first part trains the search, the rest validates its winners. */
  candles: readonly Candle[];
  /**
   * Called once per run, and has to return a new broker with new balances every time: a broker
   * mock changes the balance map it is given, so a map shared between calls would start each run
   * where the last one ended. A broker handed out twice, or starting from other balances than the
   * first (held amounts included), stops the search with an error.
   *
   * `history` holds the candles before the window being run: none for the training window, the
   * training candles for the validation window. Pass them on with {@link marketDataFrom} for a
   * strategy to warm up on.
   */
  createBroker: (history: readonly Candle[]) => BrokerMock;
  fitness: FitnessMetric;
  /** A search with more candidates than this is refused before anything runs. Defaults to 1000. */
  maxCombinations?: number;
  /** Defaults to a grid search. */
  method?: SearchMethod;
  search: SearchSpec<z.input<Schema>>;
  strategy: StrategyConstructor<Schema>;
  /** How many of the best training candidates run again on the validation window. Defaults to 5. */
  topCandidates?: number;
  tradingPair: TradingPair;
  /** Share of the candles the search trains on. Defaults to 0.8. */
  trainingShare?: number;
}

export interface CandidateRun {
  /** The chosen metric, or `null` if a decision failed or the metric is undefined. */
  fitness: number | null;
  result: BacktestResult;
  /**
   * Fills in the run. A run without any can still win: it never draws down, so it tops a ranking
   * by max drawdown.
   */
  trades: number;
}

export interface ValidationRun extends CandidateRun {
  /** Why a refused order ended the run early, so its fitness covers only part of the window. */
  stoppedBy: string | null;
}

export interface TrainedCandidate<Settings> {
  config: Settings;
  training: CandidateRun;
}

export interface ValidatedCandidate<Settings> extends TrainedCandidate<Settings> {
  validation: ValidationRun;
}

export interface SkippedCandidate {
  /** The searched values alone, as the base config is the same for every candidate. */
  config: Record<string, unknown>;
  reason: string;
}

/** A candidate whose training run ended early on an order refused for good, e.g. one below the minimum size. */
export interface StoppedCandidate<Settings> extends TrainedCandidate<Settings> {
  reason: string;
}

export interface OptimizationResult<Settings> {
  /** Runs with failed decisions. The backtest records each error in `training.result.failures`. */
  failed: TrainedCandidate<Settings>[];
  /** Candidates that completed training without errors, best training fitness first. */
  ranking: TrainedCandidate<Settings>[];
  /** Invalid combinations and duplicates after the schema applies defaults and transforms. */
  skipped: SkippedCandidate[];
  /**
   * Candidates left out of the ranking because their training run stopped early. Their fitness
   * covers a shorter, quieter stretch, which would rank them above runs that traded it all.
   */
  stopped: StoppedCandidate<Settings>[];
  trainingCandles: number;
  /**
   * The top of the ranking, run again on candles the search never saw. A config that only wins on
   * the training window was fitted to its noise, and shows it here.
   */
  validated: ValidatedCandidate<Settings>[];
  validationCandles: number;
}

export function splitCandles(
  candles: readonly Candle[],
  trainingShare: number
): {training: Candle[]; validation: Candle[]} {
  const cut = Math.round(candles.length * trainingShare);
  if (!(trainingShare > 0 && trainingShare < 1) || cut === 0 || cut === candles.length) {
    throw new Error(
      `${candles.length} candles cannot be split at a training share of ${trainingShare}: both windows need candles`
    );
  }
  return {training: candles.slice(0, cut), validation: candles.slice(cut)};
}

function wholeNumber(name: string, value: number, least: number): number {
  if (!Number.isSafeInteger(value) || value < least) {
    throw new Error(`${name} has to be a whole number of at least ${least}, not ${value}`);
  }
  return value;
}

function candidatesOf(space: readonly Dimension[], method: SearchMethod, maxCombinations: number): Candidate[] {
  const total = countCombinations(space);
  const count = method.kind === 'grid' ? total : Math.min(wholeNumber('samples', method.samples, 1), total);
  if (count > maxCombinations) {
    throw new Error(
      `The search has ${count} candidates, more than the limit of ${maxCombinations}. Narrow a range, take fewer random samples or raise maxCombinations.`
    );
  }
  return method.kind === 'grid' ? gridSearch(space) : randomSearch(space, method);
}

/** Every currency's available and held amounts; a currency with neither reads the same as one never listed. */
function balancesOf(list: readonly Balance[]): string {
  return (
    list
      .filter(({available, hold}) => !new Big(available).eq(0) || !new Big(hold).eq(0))
      .map(
        ({available, currency, hold}) =>
          `${currency} ${new Big(available).toFixed()} (+${new Big(hold).toFixed()} held)`
      )
      .sort()
      .join(', ') || 'nothing'
  );
}

/** Wraps the caller's factory so a broker that does not start the same way as the first is caught. */
function freshBrokers(
  createBroker: OptimizeOptions<ConfigSchema>['createBroker']
): (history: readonly Candle[]) => Promise<BrokerMock> {
  const handedOut = new WeakSet<BrokerMock>();
  let firstBalances: string | undefined;
  return async history => {
    const broker = createBroker(history);
    const balances = balancesOf(await broker.listBalances());
    firstBalances ??= balances;
    if (handedOut.has(broker) || balances !== firstBalances) {
      throw new Error(
        `createBroker has to return a new broker with new balances on every call, but a run started with ${balances} instead of ${firstBalances}. Build the balance map inside the factory: a broker mock changes the one it is given.`
      );
    }
    handedOut.add(broker);
    return broker;
  };
}

/**
 * Why the run ended before its last candle, or `null` when it did not. The replay stops after the
 * candle an order was refused for good on, so a refusal on the last candle cut nothing short.
 */
function stoppedEarlyBy(result: BacktestResult, window: readonly Candle[]): string | null {
  const [refused] = result.skippedAdvices;
  const last = window.at(-1);
  if (refused === undefined || last === undefined || Date.parse(refused.openTimeInISO) >= last.openTimeInMillis) {
    return null;
  }
  return result.skippedAdvices.map(skipped => skipped.reason).join('; ');
}

/**
 * Searches a strategy's settings for the ones that backtest best. Each candidate trains on the first
 * part of the candles; the best of them are then run on the rest, which the search never ranked
 * on, so that a config fitted to the noise of one stretch of the market stands out.
 */
export async function optimizeStrategy<Schema extends ConfigSchema>(
  options: OptimizeOptions<Schema>
): Promise<OptimizationResult<z.input<Schema>>> {
  const {base = {}, candles, fitness, strategy, tradingPair} = options;
  const maxCombinations = wholeNumber('maxCombinations', options.maxCombinations ?? 1000, 1);
  const topCandidates = wholeNumber('topCandidates', options.topCandidates ?? 5, 1);
  const {training, validation} = splitCandles(candles, options.trainingShare ?? 0.8);
  const space = deriveParameterSpace(strategy.schema, options.search);
  const candidates = candidatesOf(space, options.method ?? {kind: 'grid'}, maxCombinations);
  const brokerFor = freshBrokers(options.createBroker);

  const run = async (config: z.input<Schema>, window: Candle[], history: Candle[]): Promise<CandidateRun> => {
    const result = await new BacktestExecutor({
      broker: await brokerFor(history),
      candles: window,
      strategy: new strategy(config),
      tradingPair,
    }).execute();
    const score = result.failures.length === 0 ? fitnessOf(result, fitness) : null;
    return {fitness: score, result, trades: result.trades.length};
  };

  const seen = new Set<string>();
  const failed: TrainedCandidate<z.input<Schema>>[] = [];
  const ranking: TrainedCandidate<z.input<Schema>>[] = [];
  const skipped: SkippedCandidate[] = [];
  const stopped: StoppedCandidate<z.input<Schema>>[] = [];
  for (const candidate of candidates) {
    const merged = {...base, ...candidate};
    const parsed = strategy.schema.safeParse(merged);
    if (!parsed.success) {
      skipped.push({config: candidate, reason: parsed.error.issues.map(issue => issue.message).join('; ')});
      continue;
    }
    // Compare effective settings, but pass the original input to the strategy's own parser.
    const key = canonical(parsed.data);
    if (seen.has(key)) {
      skipped.push({config: candidate, reason: 'Another candidate has the same settings after schema parsing'});
      continue;
    }
    seen.add(key);
    const config = merged as z.input<Schema>;
    const trained = await run(config, training, []);
    if (trained.result.failures.length > 0) {
      failed.push({config, training: trained});
      continue;
    }
    const refusal = stoppedEarlyBy(trained.result, training);
    if (refusal === null) {
      ranking.push({config, training: trained});
    } else {
      stopped.push({config, reason: refusal, training: trained});
    }
  }
  // A stable sort, so candidates that score the same keep the order the search produced them in.
  ranking.sort((one, other) => compareFitness(fitness, one.training.fitness, other.training.fitness));

  const validated: ValidatedCandidate<z.input<Schema>>[] = [];
  for (const candidate of ranking.slice(0, topCandidates)) {
    const validationRun = await run(candidate.config, validation, training);
    validated.push({
      ...candidate,
      validation: {...validationRun, stoppedBy: stoppedEarlyBy(validationRun.result, validation)},
    });
  }

  return {
    failed,
    ranking,
    skipped,
    stopped,
    trainingCandles: training.length,
    validated,
    validationCandles: validation.length,
  };
}
