import {ms, type StringValue} from 'ms';
import {CandleBatcher, type BatchedCandle, type Candle} from '@typedtrader/exchange';
import {ATR, NotEnoughDataError, OBV, pushUpdate, RSI, SMA} from 'trading-signals';
import {scoreReadings} from './scoreReadings.js';
import type {HealthReport} from './HealthReport.js';
import {readChecks, type CheckPeriods} from './chartHealthReadings.js';
import {type Bar, toBar} from './chartHealthWindow.js';
import type {ChartHealthOptions} from './ChartHealthOptions.js';
import {type Part, part} from './timeframePart.js';

/**
 * Scores the chart health of a single instrument from 100 down to 0, by reading eight checks
 * across trend, momentum, volume, volatility and relative strength and deducting from full health
 * according to what each check is worth on its own. It reads like a credit score: 100 is an
 * instrument with nothing against it, 0 is one with the whole set against it.
 *
 * It exists because no single reading answers the question a holder actually has: whether this is
 * a pullback inside an intact trend or a breakdown. Any one check fires often enough in a healthy
 * market to be useless alone, so the total only earns its reading when several kinds of evidence
 * agree — see {@link HealthReport.soleCategory} for the case where they do not.
 *
 * Every indicator reads its own bar size, so a weekly slow average can be scored against a daily
 * window. Feed candles of any one size and they are batched up to each indicator's bar size;
 * between its own bars an indicator holds the value it last closed at, which is what reading a
 * weekly average on a daily chart means. Periods stay counts of bars at the indicator's own bar
 * size: a 200-period slow average on weekly bars is 200 weeks, not 200 days.
 *
 * Relative strength needs a second price series, so it is only read when {@link ChartHealth.add}
 * is given a benchmark candle for the same bar. Without one that check stays unread and the score
 * is optimistic by its weight, which {@link HealthReport.unreadWeight} states.
 *
 * Earnings misses, guidance cuts, insider selling, dividend cuts and short interest are not in the
 * bars at all; treat any of them as a reason to read the verdict one band worse.
 */
export class ChartHealth {
  readonly #atr: ATR;
  readonly #benchmarkBatcher: CandleBatcher;
  /** Close of the last whole benchmark bar, which the instrument's close is measured against. */
  #benchmarkClose: number | null = null;
  readonly #fastAverage: SMA;
  readonly #lookback: number;
  readonly #obv: OBV;
  readonly #parts: readonly Part[];
  readonly #rsi: RSI;
  readonly #periods: CheckPeriods;
  readonly #timeframe: StringValue;
  readonly #window: Bar[] = [];
  readonly #windowBatcher: CandleBatcher;
  readonly #windowIntervalInMillis: number;

  constructor(options: ChartHealthOptions = {}) {
    const {fastAveragePeriod = 50, lookback = 20, rsiPeriod = 14, timeframe = '1d', trueRangePeriod = 14} = options;

    this.#atr = new ATR(trueRangePeriod);
    this.#fastAverage = new SMA(fastAveragePeriod);
    this.#lookback = lookback;
    // Two bars is enough to accumulate the running volume total from the first bar onwards.
    this.#obv = new OBV(2);
    this.#rsi = new RSI(rsiPeriod);
    this.#periods = {
      fastAverage: fastAveragePeriod,
      rsi: rsiPeriod,
      trueRange: trueRangePeriod,
    };
    this.#timeframe = timeframe;
    this.#windowIntervalInMillis = ms(timeframe);
    this.#windowBatcher = new CandleBatcher(this.#windowIntervalInMillis);
    this.#benchmarkBatcher = new CandleBatcher(this.#windowIntervalInMillis);

    this.#parts = [
      part(options.trueRangeTimeframe ?? timeframe, this.#atr, bar =>
        this.#atr.add({close: bar.close.toNumber(), high: bar.high.toNumber(), low: bar.low.toNumber()})
      ),
      part(options.fastAverageTimeframe ?? timeframe, this.#fastAverage, bar =>
        this.#fastAverage.add(bar.close.toNumber())
      ),
      part(options.obvTimeframe ?? timeframe, this.#obv, bar =>
        this.#obv.add({
          close: bar.close.toNumber(),
          high: bar.high.toNumber(),
          low: bar.low.toNumber(),
          open: bar.open.toNumber(),
          volume: bar.volume.toNumber(),
        })
      ),
      part(options.rsiTimeframe ?? timeframe, this.#rsi, bar => this.#rsi.add(bar.close.toNumber())),
    ];
  }

  /**
   * Feeds one candle of any bar size, newest last. A batch that would start part-way through an
   * indicator's bar is dropped rather than scored, so the first result arrives on the first whole
   * bar of that size.
   *
   * Passing the matching candle of an index or sector proxy as `benchmark` turns on the relative
   * strength check. Both arrive in the same call so the two series cannot drift apart; leave it out
   * on every call or pass it on every call, since a benchmark seen once is held until it is
   * replaced.
   */
  add(candle: BatchedCandle | Candle, benchmark?: BatchedCandle | Candle): void {
    if (benchmark) {
      const benchmarkBar = this.#benchmarkBatcher.addToBatch(benchmark);

      if (benchmarkBar) {
        this.#benchmarkClose = benchmarkBar.close.toNumber();
      }
    }

    for (const {batcher, feed} of this.#parts) {
      const bar = batcher.addToBatch(candle);

      if (bar) {
        feed(bar);
      }
    }

    const windowBar = this.#windowBatcher.addToBatch(candle);

    if (windowBar) {
      this.#takeSnapshot(windowBar);
    }
  }

  get isReady() {
    return this.#window.length === this.#lookback;
  }

  /**
   * Bars of the card's own size needed before a report exists. An indicator on a slower bar size
   * raises this, because its own warm-up has to fit inside that many of the card's bars.
   */
  getRequiredBars() {
    const perPart = this.#parts.map(
      ({intervalInMillis, requiredInputs}) => (requiredInputs * intervalInMillis) / this.#windowIntervalInMillis
    );

    return Math.ceil(Math.max(...perPart)) + this.#lookback - 1;
  }

  getReport(): HealthReport | null {
    const latest = this.#window.at(-1);
    const oldest = this.#window.at(0);

    if (!this.isReady || !latest || !oldest) {
      return null;
    }

    const readings = readChecks({latest, oldest, periods: this.#periods, window: this.#window});
    return scoreReadings(readings, {asOf: latest.openTimeInISO, timeframe: this.#timeframe});
  }

  getReportOrThrow(): HealthReport {
    const report = this.getReport();

    if (report === null) {
      throw new NotEnoughDataError(this.getRequiredBars());
    }

    return report;
  }

  /**
   * Records the state of every indicator as of this bar. An indicator on a slower bar size has
   * not moved since its own last close, which is the value a trader reading it off a slower chart
   * would see, so its latest result is recorded again rather than skipped.
   */
  #takeSnapshot(bar: BatchedCandle): void {
    const atr = this.#atr.getResult();
    const fastAverage = this.#fastAverage.getResult();
    const obv = this.#obv.getResult();
    const rsi = this.#rsi.getResult();

    if (atr === null || fastAverage === null || obv === null || rsi === null) {
      return;
    }

    pushUpdate({
      array: this.#window,
      item: toBar(bar, {atr, benchmarkClose: this.#benchmarkClose, fastAverage, obv, rsi}),
      maxLength: this.#lookback,
      replace: false,
    });
  }
}
