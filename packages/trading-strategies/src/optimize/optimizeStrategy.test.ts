import Big from 'big.js';
import {describe, expect, it, vi} from 'vitest';
import {z} from 'zod';
import {AlpacaBrokerMock} from '@typedtrader/exchange';
import type {Candle} from '@typedtrader/exchange';
import {defineStrategy, fromHistory} from '../engine/index.js';
import {candlesAt, createBroker, flatWithCash, tradingPair} from '../engine/testing.js';
import {BuyBelowSellAbove, type BuyBelowSellAboveConfig} from '../strategy-buy-below-sell-above/buyBelowSellAbove.js';
import {MarketType} from '../strategy/MarketType.js';
import {SmaCrossover} from '../strategy-sma-crossover/smaCrossover.js';
import {marketDataFrom} from './marketDataFrom.js';
import {optimizeStrategy, splitCandles, type OptimizeOptions} from './optimizeStrategy.js';

/**
 * Bought at 88 in training, the best exit is the ceiling at 117, which sells near the top at 120.
 * The validation window dips and rallies only to 113 before falling back, so there the ceiling at
 * 117 never sells and the one at 104 is the only one that keeps its gain.
 */
const training = ['100', '89', '88', '105', '106', '120', '121', '100'];
const validation = ['89', '88', '112', '113', '95'];
const candles = candlesAt([...training, ...validation]);

type Options = OptimizeOptions<typeof BuyBelowSellAbove.schema>;

function options(overrides: Partial<Options> = {}): Options {
  return {
    base: {buyBelow: '90'},
    candles,
    createBroker: history => createBroker(flatWithCash, [...history]),
    fitness: 'returnPercentage',
    search: {sellAbove: {max: 130, min: 104, step: 13}},
    strategy: BuyBelowSellAbove,
    tradingPair,
    trainingShare: 0.6,
    ...overrides,
  };
}

const ceilings = (ranked: {config: BuyBelowSellAboveConfig}[]) => ranked.map(candidate => candidate.config.sellAbove);

/**
 * Buys once the price breaks above the highest close of the three bars before the run started,
 * and never without them. It records the bars its warm-up was given.
 */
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
  it('trains on the first share of the candles and validates on the rest', () => {
    const series = candlesAt(['1', '2', '3', '4', '5', '6', '7', '8', '9', '10']);

    const split = splitCandles(series, 0.8);

    expect(split.training.map(candle => candle.close)).toStrictEqual(['1', '2', '3', '4', '5', '6', '7', '8']);
    expect(split.validation.map(candle => candle.close)).toStrictEqual(['9', '10']);
  });

  it('refuses a split that leaves either window empty', () => {
    expect(() => splitCandles(candlesAt(['1']), 0.8), 'one candle cannot be in both windows').toThrow(
      'both windows need candles'
    );
    expect(() => splitCandles(candlesAt(['1', '2']), 1)).toThrow('both windows need candles');
    expect(() => splitCandles(candlesAt(['1', '2']), 0)).toThrow('both windows need candles');
  });
});

describe('optimizeStrategy', () => {
  it('ranks the candidates by return, highest first', async () => {
    const result = await optimizeStrategy(options());

    expect(result.trainingCandles).toBe(training.length);
    expect(result.validationCandles).toBe(validation.length);
    expect(ceilings(result.ranking)).toStrictEqual(['117', '104', '130']);
    expect(result.ranking[0]?.training.fitness).toBeCloseTo(36.67, 2);
    expect(
      result.ranking.map(candidate => candidate.training.trades),
      'the ceiling at 130 buys and never sells'
    ).toStrictEqual([2, 2, 1]);
  });

  it('ranks the candidates by max drawdown, smallest first', async () => {
    const result = await optimizeStrategy(options({fitness: 'maxDrawdownPercentage'}));

    expect(
      ceilings(result.ranking).at(-1),
      'the ceiling that never sells rides the fall from 121 to 100 and has the deepest drawdown'
    ).toBe('130');
    const drawdowns = result.ranking.map(candidate => candidate.training.fitness ?? Infinity);
    expect(drawdowns, 'a smaller loss ranks higher').toStrictEqual([...drawdowns].sort((one, other) => one - other));
  });

  it('ranks Sharpe and Sortino ratios highest first', async () => {
    for (const fitness of ['sharpeRatio', 'sortinoRatio'] as const) {
      const result = await optimizeStrategy(options({fitness}));

      expect(ceilings(result.ranking), fitness).toStrictEqual(['117', '104', '130']);
    }
  });

  it('reports how the best candidates do on candles the search never ranked on', async () => {
    const result = await optimizeStrategy(options({topCandidates: 2}));

    expect(ceilings(result.validated), 'the top two of the training ranking, in that order').toStrictEqual([
      '117',
      '104',
    ]);
    for (const candidate of result.validated) {
      expect(candidate.validation.result.totalCandles).toBe(validation.length);
      expect(candidate.validation.stoppedBy).toBeNull();
    }
    const [trainingWinner, runnerUp] = result.validated;
    expect(
      runnerUp?.validation.fitness,
      'the training winner waits for 117 and gives its gain back, which only validation shows'
    ).toBeGreaterThan(trainingWinner?.validation.fitness ?? Infinity);
  });

  it('starts every run, training and validation, from the same balances', async () => {
    const result = await optimizeStrategy(options({topCandidates: 3}));

    const runs = [
      ...result.ranking.map(candidate => candidate.training),
      ...result.validated.map(candidate => candidate.validation),
    ];
    expect(runs).toHaveLength(6);
    for (const {result: run} of runs) {
      expect(`${run.initialBaseBalance.toFixed()} / ${run.initialCounterBalance.toFixed()}`).toBe('0 / 50000');
    }
  });

  it('refuses a broker factory that shares one balance map between runs', async () => {
    const shared = new Map([
      ['BTC', {available: new Big(0), hold: new Big(0)}],
      ['USDT', {available: new Big(50000), hold: new Big(0)}],
    ]);

    await expect(
      optimizeStrategy(options({createBroker: () => new AlpacaBrokerMock({balances: shared})})),
      'the first run spends the cash, so the second would start where it ended'
    ).rejects.toThrow('createBroker has to return a new broker with new balances on every call');
  });

  it('refuses a broker factory that hands out the same broker twice', async () => {
    const broker = createBroker(flatWithCash);

    await expect(optimizeStrategy(options({createBroker: () => broker}))).rejects.toThrow(
      'createBroker has to return a new broker'
    );
  });

  it('keeps failed decisions out of the ranking and flags them during validation', async () => {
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
      topCandidates: 1,
      tradingPair,
      trainingShare: 0.5,
    });

    // A strategy that failed every decision kept its cash, beating the one that actually traded.
    expect(result.ranking.map(candidate => candidate.config.minPrice)).toStrictEqual([70]);
    expect(result.ranking[0]?.training.fitness).toBeLessThan(0);
    expect(result.failed.map(candidate => candidate.config.minPrice)).toStrictEqual([101]);
    expect(result.failed[0]?.training.fitness).toBeNull();
    expect(result.failed[0]?.training.result.failures).toHaveLength(4);
    expect(result.validated[0]?.config.minPrice).toBe(70);
    expect(result.validated[0]?.validation.fitness).toBeNull();
    expect(result.validated[0]?.validation.result.failures).toMatchObject([{reason: 'Unsupported price'}]);
  });

  it('leaves a run that a refused order stopped early out of the ranking and the validation', async () => {
    const result = await optimizeStrategy(
      options({
        base: {},
        createBroker: () => createBroker({baseBalance: '0', counterBalance: '0.5'}),
        fitness: 'maxDrawdownPercentage',
        search: {buyBelow: {values: ['90', '80']}},
      })
    );

    expect(
      result.stopped.map(candidate => candidate.config.buyBelow),
      'half a dollar buys less than the smallest order allowed, which stops the run at the dip'
    ).toStrictEqual(['90']);
    expect(result.stopped[0]?.reason).toContain('violates the trading rules');
    expect(result.stopped[0]?.training.trades).toBe(0);
    expect(
      result.ranking.map(candidate => [candidate.config.buyBelow, candidate.training.trades]),
      'the floor at 80 is never reached: it completes without a fill and has no drawdown to rank on'
    ).toStrictEqual([['80', 0]]);
    expect(result.validated.map(candidate => candidate.config.buyBelow)).toStrictEqual(['80']);
  });

  it('ranks a run whose order was refused on its last candle, which cut nothing short', async () => {
    const result = await optimizeStrategy(
      options({
        base: {},
        candles: candlesAt(['100', '100', '100', '89', '100', '100']),
        createBroker: () => createBroker({baseBalance: '0', counterBalance: '0.5'}),
        search: {buyBelow: {values: ['90']}},
        trainingShare: 4 / 6,
      })
    );

    expect(result.stopped).toStrictEqual([]);
    expect(result.ranking[0]?.training.result.skippedAdvices, 'the refusal is still on record').toHaveLength(1);
    expect(result.ranking[0]?.training.result.totalCandles).toBe(4);
  });

  it('compares every currency a broker starts with, held amounts included', async () => {
    const balances = (extra: [string, string, string][]) =>
      new Map(
        [['USDT', '50000', '0'] as [string, string, string], ...extra].map(([currency, available, hold]) => [
          currency,
          {available: new Big(available), hold: new Big(hold)},
        ])
      );
    let calls = 0;
    const startingWith = (later: [string, string, string][]) => () =>
      new AlpacaBrokerMock({balances: balances(calls++ === 0 ? [['BTC', '0', '0']] : later)});

    await expect(
      optimizeStrategy(options({createBroker: startingWith([])})),
      'a currency listed at zero starts the same as one not listed at all'
    ).resolves.toBeDefined();
    calls = 0;
    await expect(optimizeStrategy(options({createBroker: startingWith([['BTC', '0', '1']])}))).rejects.toThrow(
      'BTC 0 (+1 held)'
    );
    calls = 0;
    await expect(optimizeStrategy(options({createBroker: startingWith([['ETH', '2', '0']])}))).rejects.toThrow(
      'ETH 2 (+0 held)'
    );
  });

  it('warms the validation run up on the training bars, and on nothing after them', async () => {
    const series = candlesAt(['100', '100', '100', '100', '100', '101', '101', '101']);
    const firstValidationOpen = series[5]?.openTimeInMillis ?? NaN;
    const search = {margin: {values: [0]}};
    const warmUps: Candle[][] = [];
    const warm = await optimizeStrategy({
      candles: series,
      createBroker: history =>
        new AlpacaBrokerMock({
          balances: new Map([['USDT', {available: new Big(50000), hold: new Big(0)}]]),
          marketData: marketDataFrom(tradingPair, history),
        }),
      fitness: 'returnPercentage',
      search,
      strategy: breakout(warmUps),
      tradingPair,
      trainingShare: 0.625,
    });
    const cold = await optimizeStrategy({
      candles: series,
      createBroker: () => createBroker(flatWithCash),
      fitness: 'returnPercentage',
      search,
      strategy: breakout([]),
      tradingPair,
      trainingShare: 0.625,
    });

    expect(warm.ranking[0]?.training.trades, 'with no bars before training, the strategy never buys').toBe(0);
    expect(
      warm.validated[0]?.validation.trades,
      'the first validation bar breaks above the training bars, so it buys'
    ).toBe(1);
    expect(cold.validated[0]?.validation.trades, 'without the training bars it has nothing to break above').toBe(0);
    const validationWarmUp = warmUps.at(-1) ?? [];
    expect(
      validationWarmUp.map(bar => bar.close),
      'the last three training bars'
    ).toStrictEqual(['100', '100', '100']);
    expect(
      validationWarmUp.every(bar => bar.openTimeInMillis < firstValidationOpen),
      'no validation bar leaks into the warm-up'
    ).toBe(true);
  });

  it('runs as many random candidates as it samples, the same ones for the same seed', async () => {
    const random = options({
      method: {kind: 'random', samples: 3, seed: 11},
      search: {sellAbove: {max: 130, min: 100, step: 2}},
    });

    const first = await optimizeStrategy(random);
    const second = await optimizeStrategy(random);

    expect(first.ranking).toHaveLength(3);
    expect(ceilings(first.ranking)).toStrictEqual(ceilings(second.ranking));
  });

  it('refuses a search larger than the limit before running anything', async () => {
    const createBrokerFor = vi.fn<Options['createBroker']>(history => createBroker(flatWithCash, [...history]));

    await expect(
      optimizeStrategy(
        options({
          createBroker: createBrokerFor,
          maxCombinations: 10,
          search: {sellAbove: {max: 130, min: 100, step: 1}},
        })
      )
    ).rejects.toThrow('The search has 31 candidates, more than the limit of 10');
    await expect(
      optimizeStrategy(options({createBroker: createBrokerFor, search: {sellAbove: {max: 1e12, min: 1, step: 1}}})),
      'a range too long to build is counted, not built'
    ).rejects.toThrow('The search has 1000000000000 candidates');
    expect(createBrokerFor, 'no backtest ran').not.toHaveBeenCalled();
  });

  it('refuses counts that are not whole numbers before running anything', async () => {
    await expect(optimizeStrategy(options({method: {kind: 'random', samples: 2.5, seed: 1}}))).rejects.toThrow(
      'samples has to be a whole number'
    );
    await expect(optimizeStrategy(options({maxCombinations: 0}))).rejects.toThrow(
      'maxCombinations has to be a whole number'
    );
    await expect(optimizeStrategy(options({topCandidates: 1.5}))).rejects.toThrow(
      'topCandidates has to be a whole number'
    );
    await expect(optimizeStrategy(options({topCandidates: 0})), 'a search has to validate something').rejects.toThrow(
      'topCandidates has to be a whole number of at least 1'
    );
  });

  it('trains and validates equivalent defaults only once', async () => {
    let runs = 0;
    const result = await optimizeStrategy({
      candles,
      createBroker: () => {
        runs++;
        return createBroker(flatWithCash);
      },
      fitness: 'returnPercentage',
      search: {fastPeriod: {values: [undefined, 10, 20]}},
      strategy: SmaCrossover,
      topCandidates: 2,
      tradingPair,
    });

    expect(result.validated.map(({config}) => SmaCrossover.schema.parse(config).fastPeriod)).toStrictEqual([10, 20]);
    expect(result.skipped.map(candidate => candidate.config)).toStrictEqual([{fastPeriod: 10}]);
    expect(result.skipped[0]?.reason).toContain('same settings');
    expect(runs, 'two training runs and two validation runs').toBe(4);
  });

  it('skips and counts the combinations the schema refuses', async () => {
    const result = await optimizeStrategy({
      base: {fastTimeframe: '5m', slowTimeframe: '5m'},
      candles,
      createBroker: history => createBroker(flatWithCash, [...history]),
      fitness: 'returnPercentage',
      search: {fastPeriod: {values: [10, 20]}, slowPeriod: {values: [20]}},
      strategy: SmaCrossover,
      tradingPair,
    });

    expect(result.skipped, 'equal periods on equal bars never cross').toStrictEqual([
      {
        config: {fastPeriod: 20, slowPeriod: 20},
        reason: 'The fast and slow SMA must differ in period or timeframe, otherwise they never cross',
      },
    ]);
    expect(result.ranking.map(candidate => candidate.config.fastPeriod)).toStrictEqual([10]);
  });
});
