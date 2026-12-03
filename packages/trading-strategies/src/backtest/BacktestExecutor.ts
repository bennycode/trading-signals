import Big from 'big.js';
import {CandleBatcher, OrderSide} from '@typedtrader/exchange';
import type {Candle, FeeRate, TradingRules, TradingPair} from '@typedtrader/exchange';
import {AdviceExecutor} from '../trader/AdviceExecutor.js';
import {sessionBalances} from '../trader/sessionBalances.js';
import type {OrderAdvice, TradingSessionState} from '../trader/TradingSessionTypes.js';
import type {BacktestConfig} from './BacktestConfig.js';
import type {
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

export class BacktestExecutor {
  readonly #config: BacktestConfig;

  constructor(config: BacktestConfig) {
    this.#config = config;
  }

  async execute(): Promise<BacktestResult> {
    const {broker: exchange, candles, strategy, tradingPair} = this.#config;

    const initialBalances = await exchange.getAvailableBalances(tradingPair);
    const initialBaseBalance = initialBalances.base;
    const initialCounterBalance = initialBalances.counter;

    // Fetch static values once before the loop
    const [tradingRules, feeRates] = await Promise.all([
      exchange.getTradingRules(tradingPair),
      exchange.getFeeRates(tradingPair),
    ]);

    // The exact same advice→order translation a live TradingSession uses
    const adviceExecutor = new AdviceExecutor({broker: exchange, feeRates, pair: tradingPair, tradingRules});

    /*
     * Same call TradingSession.start() makes before the first candle, with the broker as market.
     * A live session starts "now"; a backtest starts when its first candle opens.
     */
    if (candles[0]) {
      exchange.setStartTime(candles[0].openTimeInISO);
    }
    await strategy.init?.(exchange, tradingPair);

    const trades: BacktestTrade[] = [];
    const skippedAdvices: BacktestSkippedAdvice[] = [];
    let totalFees = new Big(0);
    const firstOpenPrice = candles[0] ? new Big(candles[0].open) : new Big(0);
    const initialPortfolioValue = initialBaseBalance.mul(firstOpenPrice).plus(initialCounterBalance);
    const equityCurve = [initialPortfolioValue];

    for (const candle of candles) {
      // Step 1: Match pending orders from previous iteration against this candle
      const fills = exchange.processCandle(candle);

      if (fills.length > 0) {
        for (const fill of fills) {
          trades.push({
            advice: this.#findAdviceForFill(fill.order_id),
            fee: new Big(fill.fee),
            openTimeInISO: fill.created_at,
            price: new Big(fill.price),
            side: fill.side,
            size: new Big(fill.size),
          });
          totalFees = totalFees.plus(fill.fee);

          // Notify strategy of fill so it can update internal state
          if (strategy.onFill) {
            const fillState = await this.#buildState(tradingPair, tradingRules, feeRates);
            await strategy.onFill(fill, fillState);
          }
        }
      }

      // Step 2: Run strategy to get advice (strategies always receive 1-minute candles)
      const batchedCandle = CandleBatcher.createOneMinuteBatchedCandle([candle]);
      const state = await this.#buildState(tradingPair, tradingRules, feeRates);
      const advised = await strategy.onCandle(batchedCandle, state);
      equityCurve.push(await this.#calculatePortfolioValue(new Big(candle.close)));

      for (const advice of advised === undefined ? [] : [advised].flat()) {
        if (advice.pair && advice.pair.asString('/') !== tradingPair.asString('/')) {
          /*
           * One pair's candles are all this replays, so an order for another instrument has no
           * price to fill at here. Reported rather than dropped, because a strategy whose advice
           * silently vanished would be measured as one that never gave it.
           */
          skippedAdvices.push({
            advice,
            openTimeInISO: candle.openTimeInISO,
            reason: `This backtest replays ${tradingPair.asString('/')} only, so advice for ${advice.pair.asString('/')} cannot be filled.`,
          });
          continue;
        }

        // Step 3: Replace outstanding orders with the newest advice, mirroring TradingSession
        const openOrders = await exchange.getOpenOrders(tradingPair);
        if (openOrders.length > 0) {
          await exchange.cancelOpenOrders(tradingPair);
        }

        const outcome = await adviceExecutor.execute(advice);

        if (outcome.status === 'PLACED') {
          this.#orderAdviceMap.set(outcome.order.id, advice);
        } else {
          skippedAdvices.push({
            advice,
            openTimeInISO: candle.openTimeInISO,
            reason: outcome.error.message,
          });
        }
      }
    }

    /*
     * Cancel any orders placed on the last candle that were never filled.
     * This releases their held balances back to available so the final stats
     * correctly reflect what the portfolio actually holds.
     */
    await exchange.cancelOpenOrders(tradingPair);

    const finalBalances = await exchange.getAvailableBalances(tradingPair);
    const lastCandle = candles.at(-1);
    const lastClosePrice = lastCandle ? new Big(lastCandle.close) : new Big(0);

    const finalPortfolioValue = finalBalances.base.mul(lastClosePrice).plus(finalBalances.counter);
    const profitOrLoss = finalPortfolioValue.minus(initialPortfolioValue);

    const performance = this.#buildPerformanceSummary({
      candles,
      equityCurve,
      finalPortfolioValue,
      initialPortfolioValue,
      trades,
    });

    return {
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

  async #buildState(pair: TradingPair, tradingRules: TradingRules, feeRates: FeeRate): Promise<TradingSessionState> {
    const {broker: exchange} = this.#config;
    const [rawBalances, fills, openOrders] = await Promise.all([
      exchange.listBalances(),
      exchange.getFills(pair),
      exchange.getOpenOrders(pair),
    ]);
    const balances = sessionBalances(rawBalances, pair);
    const lastOrderSide = fills[0]?.side;

    return {
      balances: rawBalances,
      baseBalance: balances.base,
      baseBalanceOnHold: balances.baseOnHold,
      counterBalance: balances.counter,
      feeRates,
      hasOutstandingBuy: openOrders.some(order => order.side === OrderSide.BUY),
      hasOutstandingSell: openOrders.some(order => order.side === OrderSide.SELL),
      lastOrderSide,
      shortBase: balances.shortBase,
      tradingRules,
    };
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
