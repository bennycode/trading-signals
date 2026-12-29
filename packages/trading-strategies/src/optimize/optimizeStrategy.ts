import type {Candle} from '@typedtrader/exchange';
import type {z} from 'zod';
import {BacktestExecutor} from '../backtest/BacktestExecutor.js';
import {countCombinations, deriveParameterSpace, gridSearch, randomSearch} from './searchSpace.js';
import type {CandidateRun, OptimizationResult, OptimizeOptions} from './OptimizeOptions.js';

export function splitCandles(candles: readonly Candle[], trainingShare: number) {
  const cut = Math.round(candles.length * trainingShare);
  if (!(cut > 0 && cut < candles.length)) {
    throw new Error(`${candles.length} candles cannot be split at ${trainingShare}: both windows need candles`);
  }
  return {training: candles.slice(0, cut), validation: candles.slice(cut)};
}

function wholeNumber(name: string, value: number): number {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error(`${name} has to be a whole number of at least 1, not ${value}`);
  }
  return value;
}

/**
 * Searches a strategy's settings for the ones that backtest best. Each candidate trains on the first
 * part of the candles; the best of them then run on the rest, which the search never ranked on.
 */
export async function optimizeStrategy<Schema extends z.ZodType<Record<string, unknown>>>(
  options: OptimizeOptions<Schema>
): Promise<OptimizationResult<z.input<Schema>>> {
  const {base = {}, fitness, method = {kind: 'grid'}, strategy, tradingPair} = options;
  const maxCombinations = wholeNumber('maxCombinations', options.maxCombinations ?? 1000);
  const topCandidates = wholeNumber('topCandidates', options.topCandidates ?? 5);
  const {training, validation} = splitCandles(options.candles, options.trainingShare ?? 0.8);
  const space = deriveParameterSpace(strategy.schema, options.search);
  const total = countCombinations(space);
  const count = method.kind === 'grid' ? total : Math.min(wholeNumber('samples', method.samples), total);
  if (count > maxCombinations) {
    throw new Error(`The search has ${count} candidates, more than the limit of ${maxCombinations}`);
  }

  let firstStart: string | undefined;
  const run = async (config: z.input<Schema>, window: Candle[]): Promise<CandidateRun> => {
    const broker = options.createBroker();
    const result = await new BacktestExecutor({
      broker,
      candles: window,
      strategy: new strategy(config),
      tradingPair,
    }).execute();
    const start = `${result.initialBaseBalance.toFixed()} / ${result.initialCounterBalance.toFixed()}`;
    firstStart ??= start;
    if (start !== firstStart) {
      throw new Error(`createBroker has to return a new broker with new balances on every call, not ${start}`);
    }
    // The replay stops after the candle an order was refused for good on, so one on the last candle cut nothing short.
    const [refused] = result.skippedAdvices;
    const stopped = refused && Date.parse(refused.openTimeInISO) < (window.at(-1)?.openTimeInMillis ?? 0);
    return {
      fitness: result.failures.length > 0 ? null : (result.performance[fitness]?.toNumber() ?? null),
      result,
      stoppedBy: stopped ? result.skippedAdvices.map(skipped => skipped.reason).join('; ') : null,
    };
  };

  const seen = new Set<string>();
  const result: OptimizationResult<z.input<Schema>> = {excluded: [], ranking: [], skipped: [], validated: []};
  for (const candidate of method.kind === 'grid' ? gridSearch(space) : randomSearch(space, method)) {
    const merged = {...base, ...candidate};
    const parsed = strategy.schema.safeParse(merged);
    // Zod writes its output in schema order, so equal effective settings serialize the same.
    const key = parsed.success ? JSON.stringify(parsed.data) : '';
    if (!parsed.success || seen.has(key)) {
      const reason =
        parsed.error?.issues.map(issue => issue.message).join('; ') ?? 'Same settings as another candidate';
      result.skipped.push({config: candidate, reason});
      continue;
    }
    seen.add(key);
    // The strategy parses its own input, so it gets the original rather than the parsed output.
    const config = merged as z.input<Schema>;
    const trained = await run(config, training);
    const complete = trained.result.failures.length === 0 && trained.stoppedBy === null;
    (complete ? result.ranking : result.excluded).push({config, training: trained});
  }
  // A stable sort, so candidates that score the same keep their search order. A `null` ranks last.
  result.ranking.sort(({training: {fitness: one}}, {training: {fitness: other}}) => {
    if (one === null || other === null) {
      return Number(one === null) - Number(other === null);
    }
    return fitness === 'maxDrawdownPercentage' ? one - other : other - one;
  });
  for (const candidate of result.ranking.slice(0, topCandidates)) {
    result.validated.push({...candidate, validation: await run(candidate.config, validation)});
  }
  return result;
}
