import Big from 'big.js';
import {describe, expect, it, vi} from 'vitest';
import {z} from 'zod';
import {AlpacaBrokerMock} from '@typedtrader/exchange';
import type {Candle} from '@typedtrader/exchange';
import {defineStrategy, fromHistory} from '../engine/index.js';
import {createBroker, flatWithCash} from '../engine/testBroker.js';
import {candlesAt, tradingPair} from '../engine/testCandles.js';
import {BuyBelowSellAbove, type BuyBelowSellAboveConfig} from '../strategy-buy-below-sell-above/buyBelowSellAbove.js';
import {MarketType} from '../strategy/MarketType.js';
import {SmaCrossover} from '../strategy-sma-crossover/smaCrossover.js';
import {marketDataFrom} from './marketDataFrom.js';
import {optimizeStrategy, splitCandles} from './optimizeStrategy.js';
import type {OptimizeOptions} from './OptimizeOptions.js';

/**
 * Bought at 88 in training, the best exit is the ceiling at 117, which sells near the top at 120.
 * The validation window dips and rallies only to 113 before falling back, so there the ceiling at
 * 117 never sells and the one at 104 is the only one that keeps its gain.
 */
const candles = candlesAt(['100', '89', '88', '105', '106', '120', '121', '100', '89', '88', '112', '113', '95']);

type Options = OptimizeOptions<typeof BuyBelowSellAbove.schema>;

function options(overrides: Partial<Options> = {}): Options {
  return {
    base: {buyBelow: '90'},
    candles,
    createBroker: () => createBroker(flatWithCash),
    fitness: 'returnPercentage',
    search: {sellAbove: {max: 130, min: 104, step: 13}},
    strategy: BuyBelowSellAbove,
    tradingPair,
    trainingShare: 8 / 13,
    ...overrides,
  };
}

const ceilings = (ranked: {config: BuyBelowSellAboveConfig}[]) => ranked.map(candidate => candidate.config.sellAbove);

/** Buys once the price breaks above the highest close of the three bars before the run, and records its warm-up. */
function breakout(warmUps: Candle[][]) {
  return defineStrategy(z.object({margin: z.number().default(0)}))({
    indicators: {
      recentHigh: fromHistory(3, '1m', (bars: Candle[]) => {
        warmUps.push(bars);
        return bars.length === 0 ? undefined : Math.max(...bars.map(bar => Number(bar.close)));
      }),
    },
    long: {
      open: {
        because: () => 'Price broke above the bars before the run',
        limit: ({candle}) => candle.close,
        spend: 'all',
        when: ({candle, config, recentHigh}) => candle.close.gt(recentHigh + config.margin),
      },
    },
    markets: [MarketType.BULLISH],
    name: 'test/breakout',
  });
}

describe('splitCandles', () => {
  it('trains on the first share of the candles and refuses an empty window', () => {
    const split = splitCandles(candlesAt(['1', '2', '3', '4', '5']), 0.8);

    expect(split.training).toHaveLength(4);
    expect(split.validation.map(candle => candle.close)).toStrictEqual(['5']);
    expect(() => splitCandles(candlesAt(['1', '2']), 0.1)).toThrow('both windows need candles');
    expect(() => splitCandles(candlesAt(['1']), 0.8)).toThrow('both windows need candles');
    expect(() => splitCandles(candlesAt(['1', '2']), 1)).toThrow('both windows need candles');
  });
});

describe('optimizeStrategy', () => {
  it('ranks by return, Sharpe and Sortino highest first, and by drawdown smallest first', async () => {
    for (const fitness of ['returnPercentage', 'sharpeRatio', 'sortinoRatio'] as const) {
      expect(ceilings((await optimizeStrategy(options({fitness}))).ranking), fitness).toStrictEqual([
        '117',
        '104',
        '130',
      ]);
    }
    const byDrawdown = await optimizeStrategy(options({fitness: 'maxDrawdownPercentage'}));
    expect(ceilings(byDrawdown.ranking).at(-1), 'the ceiling that never sells rides the fall from 121').toBe('130');
  });

  it('reports how the best candidates do on candles the search never ranked on', async () => {
    const result = await optimizeStrategy(options({topCandidates: 2}));

    expect(result.ranking[0]?.training.fitness).toBeCloseTo(36.67, 2);
    expect(ceilings(result.validated)).toStrictEqual(['117', '104']);
    const [trainingWinner, runnerUp] = result.validated;
    expect(trainingWinner?.validation.result.totalCandles).toBe(5);
    expect(
      runnerUp?.validation.fitness,
      'the training winner waits for 117 and gives its gain back, which only validation shows'
    ).toBeGreaterThan(trainingWinner?.validation.fitness ?? Infinity);
  });

  it('starts every run from the same balances and refuses a factory that does not', async () => {
    const result = await optimizeStrategy(options({topCandidates: 3}));
    const runs = [...result.ranking.map(c => c.training), ...result.validated.map(c => c.validation)];
    expect(runs.map(({result: run}) => run.initialCounterBalance.toFixed())).toStrictEqual(Array(6).fill('50000'));

    const shared = new Map([['USDT', {available: new Big(50000), hold: new Big(0)}]]);
    await expect(
      optimizeStrategy(options({createBroker: () => new AlpacaBrokerMock({balances: shared})})),
      'the first run spends the cash, so the second would start where it ended'
    ).rejects.toThrow('createBroker has to return a new broker');
    const broker = createBroker(flatWithCash);
    await expect(optimizeStrategy(options({createBroker: () => broker}))).rejects.toThrow('new broker');
  });

  it('excludes runs with failed decisions and gives their validation no fitness', async () => {
    const strategy = defineStrategy(z.object({minPrice: z.number()}))({
      long: {
        open: {
          because: 'Buy at the first opportunity',
          spend: 'all',
          when: ({close, config}) => {
            if (close < config.minPrice) {
              throw new Error('Unsupported price');
            }
            return true;
          },
        },
      },
      markets: [MarketType.BULLISH],
      name: 'test/failed-decisions',
    });

    const result = await optimizeStrategy({
      candles: candlesAt(['100', '100', '80', '70', '65', '70', '75', '80']),
      createBroker: () => createBroker(flatWithCash),
      fitness: 'returnPercentage',
      search: {minPrice: {values: [101, 70]}},
      strategy,
      tradingPair,
      trainingShare: 0.5,
    });

    expect(
      result.excluded.map(c => c.config.minPrice),
      'kept its cash, which would beat a real trade'
    ).toStrictEqual([101]);
    expect(result.excluded[0]?.training.fitness).toBeNull();
    expect(result.validated.map(c => c.config.minPrice)).toStrictEqual([70]);
    expect(result.validated[0]?.validation.fitness).toBeNull();
    expect(result.validated[0]?.validation.result.failures).toMatchObject([{reason: 'Unsupported price'}]);
  });

  it('excludes a run a refused order stopped early, but not one refused on its last candle', async () => {
    const tooPoor = () => createBroker({baseBalance: '0', counterBalance: '0.5'});
    const early = await optimizeStrategy(
      options({base: {}, createBroker: tooPoor, search: {buyBelow: {values: ['90', '80']}}})
    );
    const last = await optimizeStrategy(
      options({
        base: {},
        candles: candlesAt(['100', '100', '100', '89', '100', '100']),
        createBroker: tooPoor,
        search: {buyBelow: {values: ['90']}},
        trainingShare: 4 / 6,
      })
    );

    expect(
      early.excluded.map(c => c.config.buyBelow),
      'half a dollar is below the minimum order'
    ).toStrictEqual(['90']);
    expect(early.excluded[0]?.training.stoppedBy).toContain('violates the trading rules');
    expect(
      early.ranking.map(c => c.config.buyBelow),
      'the floor at 80 is never reached'
    ).toStrictEqual(['80']);
    expect(last.excluded).toStrictEqual([]);
    expect(last.ranking[0]?.training.result.skippedAdvices, 'the refusal is still on record').toHaveLength(1);
  });

  it('warms the validation run up on the training bars, and on nothing after them', async () => {
    const series = candlesAt(['100', '100', '100', '100', '100', '101', '101', '101']);
    const warmUps: Candle[][] = [];
    const common = {candles: series, search: {margin: {values: [0]}}, tradingPair};
    const warm = await optimizeStrategy({
      ...common,
      createBroker: () =>
        new AlpacaBrokerMock({
          balances: new Map([['USDT', {available: new Big(50000), hold: new Big(0)}]]),
          marketData: marketDataFrom(tradingPair, series),
        }),
      fitness: 'returnPercentage',
      strategy: breakout(warmUps),
      trainingShare: 0.625,
    });
    const cold = await optimizeStrategy({
      ...common,
      createBroker: () => createBroker(flatWithCash),
      fitness: 'returnPercentage',
      strategy: breakout([]),
      trainingShare: 0.625,
    });

    expect(warm.ranking[0]?.training.result.trades, 'no bars before training, so no buy').toHaveLength(0);
    expect(warm.validated[0]?.validation.result.trades, 'breaks above the training bars').toHaveLength(1);
    expect(cold.validated[0]?.validation.result.trades, 'nothing to break above').toHaveLength(0);
    expect(
      warmUps.at(-1)?.map(bar => bar.openTimeInMillis),
      'the last three training bars, none of validation'
    ).toStrictEqual(series.slice(2, 5).map(bar => bar.openTimeInMillis));
  });

  it('warms the training run up on candles from before the series', async () => {
    const earlier = candlesAt(['99', '99', '99']);
    const series = candlesAt(['100', '100', '100', '100'], 3 * 60_000);
    const warmUps: Candle[][] = [];
    const result = await optimizeStrategy({
      candles: series,
      createBroker: () =>
        new AlpacaBrokerMock({
          balances: new Map([['USDT', {available: new Big(50000), hold: new Big(0)}]]),
          marketData: marketDataFrom(tradingPair, [...earlier, ...series]),
        }),
      fitness: 'returnPercentage',
      search: {margin: {values: [0]}},
      strategy: breakout(warmUps),
      tradingPair,
      trainingShare: 0.5,
    });

    expect(
      warmUps[0]?.map(bar => bar.close),
      'only the bars before training'
    ).toStrictEqual(['99', '99', '99']);
    expect(result.ranking[0]?.training.result.trades).toHaveLength(1);
  });

  it('runs as many random candidates as it samples, the same ones for the same seed', async () => {
    const random = options({
      method: {kind: 'random', samples: 3, seed: 11},
      search: {sellAbove: {max: 130, min: 100, step: 2}},
    });

    const first = await optimizeStrategy(random);

    expect(first.ranking).toHaveLength(3);
    expect(ceilings(first.ranking)).toStrictEqual(ceilings((await optimizeStrategy(random)).ranking));
  });

  it('refuses a search too large or counts that are not whole numbers before running anything', async () => {
    const createBrokerFor = vi.fn<Options['createBroker']>(() => createBroker(flatWithCash));
    const refused = (overrides: Partial<Options>) =>
      optimizeStrategy(options({createBroker: createBrokerFor, ...overrides}));

    await expect(refused({maxCombinations: 10, search: {sellAbove: {max: 130, min: 100, step: 1}}})).rejects.toThrow(
      'The search has 31 candidates, more than the limit of 10'
    );
    await expect(
      refused({search: {sellAbove: {max: 1e12, min: 1, step: 1}}}),
      'a range too long to build is counted, not built'
    ).rejects.toThrow('The search has 1000000000000 candidates');
    await expect(refused({method: {kind: 'random', samples: 2.5, seed: 1}})).rejects.toThrow('samples has to be');
    await expect(refused({maxCombinations: 0})).rejects.toThrow('maxCombinations has to be');
    await expect(refused({topCandidates: 1.5})).rejects.toThrow('topCandidates has to be');
    expect(createBrokerFor, 'no backtest ran').not.toHaveBeenCalled();
  });

  it('skips combinations the schema refuses and settings equal after defaults', async () => {
    let runs = 0;
    const result = await optimizeStrategy({
      base: {fastTimeframe: '5m', slowTimeframe: '5m'},
      candles,
      createBroker: () => {
        runs++;
        return createBroker(flatWithCash);
      },
      fitness: 'returnPercentage',
      search: {fastPeriod: {values: [undefined, 10, 20]}, slowPeriod: {values: [20]}},
      strategy: SmaCrossover,
      tradingPair,
    });

    expect(result.skipped).toStrictEqual([
      {config: {fastPeriod: 10, slowPeriod: 20}, reason: 'Same settings as another candidate'},
      {
        config: {fastPeriod: 20, slowPeriod: 20},
        reason: 'The fast and slow SMA must differ in period or timeframe, otherwise they never cross',
      },
    ]);
    expect(runs, 'one training run and one validation run').toBe(2);
  });
});
