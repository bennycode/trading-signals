import Big from 'big.js';
import {AccountRuntime} from '../account/AccountRuntime.js';
import type {BacktestConfig} from './BacktestConfig.js';
import type {BacktestFailure, BacktestResult, BacktestSkippedAdvice, BacktestTrade} from './BacktestResult.js';
import {AdviceTracker} from './AdviceTracker.js';
import {simulateAccount} from './simulateAccount.js';
import {BACKTEST_RUN_ID, replayCandles} from './replayCandles.js';
import {summarizePerformance} from './summarizePerformance.js';

/**
 * Runs a strategy over past candles exactly as it runs live: on an {@link AccountRuntime}, deciding
 * from the account's ledger and having its orders carried out by the router, against a mock broker
 * that fills them. Only the clock and the market are simulated, so a backtest measures the run a live
 * session would make.
 */
export class BacktestExecutor {
  readonly #config: BacktestConfig;
  readonly #advices = new AdviceTracker();

  constructor(config: BacktestConfig) {
    this.#config = config;
  }

  async execute(): Promise<BacktestResult> {
    const {broker, candles, strategy, tradingPair} = this.#config;

    const initialBalances = await broker.getAvailableBalances(tradingPair);
    const initialBaseBalance = initialBalances.base;
    const initialCounterBalance = initialBalances.counter;

    // A live session starts "now"; a backtest starts when its first candle opens, warm-up included.
    const first = candles[0];
    if (first) {
      broker.setStartTime(first.openTimeInISO);
    }
    const clock = {now: first?.openTimeInMillis ?? Date.now()};
    const {ledger, runtime} = simulateAccount(broker, () => clock.now);

    const trades: BacktestTrade[] = [];
    const skippedAdvices: BacktestSkippedAdvice[] = [];
    // As live, a failed decision is retried on the next candle; it is reported, not hidden.
    const failures: BacktestFailure[] = [];
    runtime.on('failure', (_id, error) =>
      failures.push({openTimeInISO: new Date(clock.now).toISOString(), reason: error.message})
    );
    const firstOpenPrice = first ? new Big(first.open) : new Big(0);
    const initialPortfolioValue = initialBaseBalance.mul(firstOpenPrice).plus(initialCounterBalance);
    const equityCurve = [initialPortfolioValue];
    const tracked = this.#advices.track(strategy, skippedAdvices, () => new Date(clock.now).toISOString());

    // However the replay ends, the strategy and the ledger let go of the caller's broker.
    try {
      const stop = await runtime.addOnCandles(tracked, {id: BACKTEST_RUN_ID, pair: tradingPair});
      try {
        await replayCandles(candles, {
          advices: this.#advices,
          broker,
          clock,
          equityCurve,
          runtime,
          skippedAdvices,
          trades,
          tradingPair,
        });
      } finally {
        /*
         * Orders never filled come off the book, as when a live strategy is stopped. That releases
         * their held balances, so the final stats reflect what the portfolio actually holds.
         */
        await stop({cancelOpenOrders: true});
      }
    } finally {
      await ledger.stop();
    }
    const totalFees = trades.reduce((sum, trade) => sum.plus(trade.fee), new Big(0));

    const finalBalances = await broker.getAvailableBalances(tradingPair);
    const lastCandle = candles.at(-1);
    const lastClosePrice = lastCandle ? new Big(lastCandle.close) : new Big(0);

    const finalPortfolioValue = finalBalances.base.mul(lastClosePrice).plus(finalBalances.counter);
    const profitOrLoss = finalPortfolioValue.minus(initialPortfolioValue);

    const performance = summarizePerformance({
      candles,
      equityCurve,
      finalPortfolioValue,
      initialPortfolioValue,
      trades,
    });

    return {
      failures,
      finalBaseBalance: finalBalances.base,
      finalCounterBalance: finalBalances.counter,
      initialBaseBalance,
      initialCounterBalance,
      performance,
      profitOrLoss,
      skippedAdvices,
      totalCandles: candles.length,
      totalFees,
      trades,
    };
  }
}
