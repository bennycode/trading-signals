import Big from 'big.js';
import {ONE_MINUTE_IN_MS} from '@typedtrader/exchange';
import type {Candle, Fill, TradingPair} from '@typedtrader/exchange';
import {AccountLedger} from '../account/AccountLedger.js';
import {AccountRuntime, type CandleStrategy, type Decision, type DecisionOutcome} from '../account/AccountRuntime.js';
import {InMemoryOrderJournal} from '../account/OrderJournal.js';
import {OrderRouter} from '../account/OrderRouter.js';
import {InMemoryOwnershipStore} from '../account/OwnershipStore.js';
import type {OrderAdvice} from '../trader/TradingSessionTypes.js';
import type {BacktestConfig} from './BacktestConfig.js';
import type {
  BacktestFailure,
  BacktestPerformanceSummary,
  BacktestResult,
  BacktestSkippedAdvice,
  BacktestTrade,
} from './BacktestResult.js';
import {PerformanceCalculator} from './PerformanceCalculator.js';

interface PerformanceSummaryConfig {
  candles: Candle[];
  /** Portfolio value at the initial open, followed by one entry per processed candle. */
  equityCurve: readonly Big[];
  finalPortfolioValue: Big;
  initialPortfolioValue: Big;
  trades: BacktestTrade[];
}

/** The name the strategy runs under on the simulated account. */
const RUN_ID = 'backtest';

/**
 * Runs a strategy over past candles exactly as it runs live: on an {@link AccountRuntime}, deciding
 * from the account's ledger and having its orders carried out by the router, against a mock broker
 * that fills them. Only the clock and the market are simulated, so a backtest measures the run a live
 * session would make.
 */
export class BacktestExecutor {
  readonly #config: BacktestConfig;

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
    const now = () => clock.now;
    const ledger = new AccountLedger({broker, store: new InMemoryOwnershipStore()});
    const router = new OrderRouter({broker, journal: new InMemoryOrderJournal(), ledger, now});
    const market = {
      getRecentCandles: broker.getRecentCandles.bind(broker),
      getRecentCandlesForPairs: async (pairs: readonly TradingPair[], count: number, intervalInMillis: number) => {
        const byPair = new Map<string, Candle[]>();
        // As live, an instrument whose history cannot be read is left out rather than failing the rest.
        for (const pair of pairs) {
          await broker
            .getRecentCandles(pair, count, intervalInMillis)
            .then(candles => byPair.set(pair.asString('/'), candles))
            .catch(() => undefined);
        }
        return byPair;
      },
    };
    const runtime = new AccountRuntime({candles: broker, ledger, market, now, router});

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
    const tracked = this.#tracking(strategy, skippedAdvices, () => new Date(clock.now).toISOString());

    // However the replay ends, the strategy and the ledger let go of the caller's broker.
    try {
      const stop = await runtime.addOnCandles(tracked, {id: RUN_ID, pair: tradingPair});
      try {
        await this.#replay(candles, {broker, clock, equityCurve, runtime, skippedAdvices, trades, tradingPair});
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
    // A refused order ends the replay early. Prices after that point are not part of the run.
    const processed = candles.slice(0, equityCurve.length - 1);
    const lastCandle = processed.at(-1);
    const lastClosePrice = lastCandle ? new Big(lastCandle.close) : new Big(0);

    const finalPortfolioValue = finalBalances.base.mul(lastClosePrice).plus(finalBalances.counter);
    const profitOrLoss = finalPortfolioValue.minus(initialPortfolioValue);

    const performance = this.#buildPerformanceSummary({
      candles: processed,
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
      totalCandles: processed.length,
      totalFees,
      trades,
    };
  }

  async #replay(
    candles: readonly Candle[],
    run: {
      broker: BacktestConfig['broker'];
      clock: {now: number};
      equityCurve: Big[];
      runtime: AccountRuntime;
      skippedAdvices: readonly BacktestSkippedAdvice[];
      trades: BacktestTrade[];
      tradingPair: TradingPair;
    }
  ): Promise<void> {
    const {broker, clock, equityCurve, runtime, skippedAdvices, trades, tradingPair} = run;
    for (const candle of candles) {
      clock.now = candle.openTimeInMillis;
      /*
       * Labelled with the pair being traded: a market-data feed can name the instrument differently
       * from the broker (Trading212's AAPL_US_EQ is AAPL to the feed), and the broker only matches
       * orders against, and streams, candles of their own pair. Strategies decide on one-minute
       * candles, so an hourly or daily one is handed to them as one step of that length.
       */
      const fills = broker.processCandle({
        ...candle,
        base: tradingPair.base,
        counter: tradingPair.counter,
        sizeInMillis: ONE_MINUTE_IN_MS,
      });
      for (const fill of fills) {
        trades.push(this.#trade(fill));
      }
      // The run decides in turns; its turn settling means the candle and the fills before it are done.
      await runtime.settled(RUN_ID);
      equityCurve.push(await this.#calculatePortfolioValue(new Big(candle.close)));
      /*
       * A live monitor stops a strategy whose order was refused for good. Trading on past that point
       * would measure a run that never happens.
       */
      if (skippedAdvices.length > 0) {
        break;
      }
    }
  }

  /**
   * The strategy as it is, with each of its decisions remembered, so the advice behind every placed
   * order and every refusal can be named in the result.
   */
  #tracking(strategy: CandleStrategy, skipped: BacktestSkippedAdvice[], at: () => string): CandleStrategy {
    let decided: Decision = [];
    const adviceFor = (pair: string, slot: string) =>
      decided.find(entry => entry.pair.asString('/') === pair)?.orders.find(order => order.slot === slot)?.advice;
    return {
      decide: async context => {
        decided = await strategy.decide(context);
        return decided;
      },
      init: async (market, pair) => strategy.init?.(market, pair),
      onFill: async (fill, state) => strategy.onFill?.(fill, state),
      onOutcome: (outcome: DecisionOutcome) => {
        for (const {outcomes, pair} of outcome) {
          for (const result of outcomes) {
            const advice = adviceFor(pair.asString('/'), result.slot);
            if (advice && result.status === 'placed') {
              this.#orderAdviceMap.set(result.order.id, advice);
            }
            if (advice && result.status === 'refused') {
              skipped.push({advice, openTimeInISO: at(), reason: result.reason.message});
            }
          }
        }
        return strategy.onOutcome?.(outcome);
      },
    };
  }

  #trade(fill: Fill): BacktestTrade {
    return {
      advice: this.#findAdviceForFill(fill.order_id),
      fee: new Big(fill.fee),
      openTimeInISO: fill.created_at,
      price: new Big(fill.price),
      side: fill.side,
      size: new Big(fill.size),
    };
  }

  /** Map to track which order_id corresponds to which advice */
  readonly #orderAdviceMap = new Map<string, OrderAdvice>();

  #findAdviceForFill(orderId: string): OrderAdvice {
    const advice = this.#orderAdviceMap.get(orderId);
    if (!advice) {
      // Fabricating a fallback advice here would silently corrupt the cycle/win-rate stats
      throw new Error(`No advice recorded for filled order "${orderId}"`);
    }
    return advice;
  }

  async #calculatePortfolioValue(price: Big): Promise<Big> {
    const {broker, tradingPair} = this.#config;
    const balances = await broker.listBalances();
    const total = (currency: string) => {
      const balance = balances.find(item => item.currency === currency);
      return new Big(balance?.available ?? 0).plus(balance?.hold ?? 0);
    };
    return total(tradingPair.base).mul(price).plus(total(tradingPair.counter));
  }

  #buildPerformanceSummary({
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
}
