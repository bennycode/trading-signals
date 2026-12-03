import {describe, it, vi} from 'vitest';
import type {ExpectStatic} from 'vitest';
import type {Candle} from '@typedtrader/exchange';
import type {TradingSessionStrategy} from '../trader/index.js';
import {BuyBelowSellAbove} from '../strategy-buy-below-sell-above/buyBelowSellAbove.js';
import {BuyOnce} from '../strategy-buy-once/buyOnce.js';
import {CoinFlip} from '../strategy-coin-flip/coinFlip.js';
import {MeanReversion} from '../strategy-mean-reversion/meanReversion.js';
import {MultiIndicatorConfluence} from '../strategy-multi-indicator-confluence/multiIndicatorConfluence.js';
import {NoopStrategy} from '../strategy-noop/NoopStrategy.js';
import {Protected} from '../strategy-protected/protected.js';
import {Scalp} from '../strategy-scalp/scalp.js';
import {SmaCrossover} from '../strategy-sma-crossover/smaCrossover.js';
import {TrailingStop} from '../strategy-trailing-stop/trailingStop.js';
import {
  backtest,
  dailyCandles,
  flatCandles,
  flatWithCash,
  holdingFromTheStart,
  liveReplay,
  loadCandles,
  summary,
  WEEK_LONG_TIMEOUT,
} from './testing.js';
import type {Balances} from './testing.js';

/**
 * What every strategy does on real prices, end to end: the trades it makes and what it holds at the
 * end. These pin behaviour while the machinery underneath is replaced, so a snapshot that changes
 * has to be explained by the change that moved it.
 *
 * Each run goes through both paths a strategy can take, a backtest and a live session, and the two
 * have to agree before the outcome is compared at all.
 */

const week = loadCandles();

/**
 * Runs a strategy through a backtest and through a live session, and returns what they agree on.
 * `beforeEachRun` resets anything the strategy draws on besides prices, so both runs see the same.
 */
async function outcome(
  expect: ExpectStatic,
  make: () => TradingSessionStrategy,
  candles: Candle[],
  balances: Balances,
  options: {beforeEachRun?: () => void; history?: Candle[]} = {}
): Promise<string> {
  const history = options.history ?? [];
  options.beforeEachRun?.();
  const backtested = summary(await backtest(make(), candles, balances, history));
  options.beforeEachRun?.();
  const live = await liveReplay(make(), candles, balances, history);

  expect(summary(live), 'a live session and a backtest of the same run end the same way').toBe(backtested);
  /*
   * A backtest replaces its order on every advising candle, so only the live count says whether an
   * order already working was left alone. Re-sending it fills at the same simulated price, which
   * leaves the trades unchanged and is visible nowhere else.
   */
  return `${backtested}\nlive orders placed: ${live.ordersPlaced}`;
}

/*
 * Every run here replays real prices twice, and under coverage, side by side with the others, even
 * a short window outgrows the default timeout.
 */
describe('strategy outcomes', {timeout: WEEK_LONG_TIMEOUT}, () => {
  it('Noop', async ({expect}) => {
    expect(await outcome(expect, () => new NoopStrategy(), week.slice(0, 60), flatWithCash)).toMatchInlineSnapshot(`
      "end: 50000 USDT, 0 BTC
      live orders placed: 0"
    `);
  });

  it('BuyOnce, with a stop loss', async ({expect}) => {
    expect(await outcome(expect, () => new BuyOnce({spend: '10000', stopLossPct: '5'}), week, flatWithCash))
      .toMatchInlineSnapshot(`
      "BUY 0.19322907 @ 51622.99
      SELL 0.1932 @ 49041.84
      end: 49460.671 USDT, 0.000029069919 BTC
      live orders placed: 2"
    `);
  });

  it('BuyBelowSellAbove', async ({expect}) => {
    expect(
      await outcome(expect, () => new BuyBelowSellAbove({buyBelow: '47000', sellAbove: '52000'}), week, flatWithCash)
    ).toMatchInlineSnapshot(`
      "BUY 1.0636 @ 46935.84
      SELL 1.0636 @ 52034.8
      BUY 1.1762 @ 46914.64
      end: 1.5850296 USDT, 1.1762 BTC
      live orders placed: 3"
    `);
  });

  it('CoinFlip', async ({expect}) => {
    let seed = 0;
    const reseed = () => {
      seed = 7;
    };
    vi.spyOn(globalThis.crypto, 'getRandomValues').mockImplementation(array => {
      if (array instanceof Uint8Array) {
        for (let index = 0; index < array.length; index++) {
          seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
          array[index] = (seed >> 16) & 0xff;
        }
      }
      return array;
    });

    expect(await outcome(expect, () => new CoinFlip(), flatCandles(10, '100'), flatWithCash, {beforeEachRun: reseed}))
      .toMatchInlineSnapshot(`
      "BUY 498.75312 @ 100
      SELL 498.7531 @ 100
      BUY 496.26554 @ 100
      SELL 496.2655 @ 100
      end: 49502.485 USDT, 0.000053366584 BTC
      live orders placed: 4"
    `);
  });

  it('MeanReversion', async ({expect}) => {
    expect(await outcome(expect, () => new MeanReversion(), week.slice(0, 2880), flatWithCash)).toMatchInlineSnapshot(`
      "BUY 0.90268136 @ 55252.4
      SELL 0.9026 @ 57291.93
      BUY 0.92836633 @ 55424
      end: 0.006777955 USDT, 0.92844769 BTC
      live orders placed: 3"
    `);
  });

  it('MultiIndicatorConfluence', async ({expect}) => {
    const strategy = () =>
      new MultiIndicatorConfluence({
        bollingerDeviationMultiplier: 2,
        bollingerPeriod: 1,
        emaLongPeriod: 26,
        emaShortPeriod: 12,
        macdLongPeriod: 26,
        macdShortPeriod: 12,
        macdSignalPeriod: 9,
        rsiOverbought: 70,
        rsiOversold: 30,
        rsiPeriod: 14,
      });

    expect(await outcome(expect, strategy, week.slice(0, 120), flatWithCash)).toMatchInlineSnapshot(`
      "BUY 0.9626857 @ 51808.51
      SELL 0.9626 @ 51719.53
      BUY 0.95868064 @ 51671.96
      SELL 0.9587 @ 51465.52
      end: 49216.651 USDT, 0.000066341029 BTC
      live orders placed: 4"
    `);
  });

  it('Protected', async ({expect}) => {
    expect(await outcome(expect, () => new Protected({stopLossPct: '5'}), week, holdingFromTheStart))
      .toMatchInlineSnapshot(`
      "SELL 1 @ 49032.71
      end: 48959.161 USDT, 0 BTC
      live orders placed: 1"
    `);
  });

  it('Scalp', async ({expect}) => {
    const [first] = week;
    const rangingMonth = dailyCandles(
      Array.from({length: 30}, (_, day) => String(51_000 + 300 * Math.abs(5 - (day % 10)))),
      first?.openTimeInMillis ?? 0
    );

    expect(
      await outcome(expect, () => new Scalp({emaPeriod: 5, offset: '300'}), week.slice(0, 720), flatWithCash, {
        history: rangingMonth,
      })
    ).toMatchInlineSnapshot(`
      "BUY 0.96494083 @ 51687.43
      SELL 0.9649 @ 51987.43
      end: 50087.427 USDT, 0.000040832243 BTC
      live orders placed: 3"
    `);
  });

  it('SmaCrossover', async ({expect}) => {
    expect(await outcome(expect, () => new SmaCrossover(), week.slice(0, 360), holdingFromTheStart))
      .toMatchInlineSnapshot(`
      "SELL 1 @ 51212.15
      BUY 0.99405146 @ 51261.65
      SELL 0.994 @ 51144.4
      BUY 0.98519442 @ 51344.16
      end: 0.009391 USDT, 0.98524589 BTC
      live orders placed: 4"
    `);
  });

  it('TrailingStop', async ({expect}) => {
    expect(
      await outcome(expect, () => new TrailingStop({exitOrder: 'market', trailDownPct: '5'}), week, holdingFromTheStart)
    ).toMatchInlineSnapshot(`
      "SELL 1 @ 54093.82
      end: 53958.585 USDT, 0 BTC
      live orders placed: 1"
    `);
  });
});
