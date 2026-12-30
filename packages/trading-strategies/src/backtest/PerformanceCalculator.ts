import Big from 'big.js';
import type {Candle} from '@typedtrader/exchange';
import {OrderSide} from '@typedtrader/exchange';
import type {BacktestTrade} from './BacktestResult.js';

export class PerformanceCalculator {
  /**
   * Calculates the unannualized Sharpe ratio from consecutive portfolio equity returns.
   *
   * `null` when there is no deviation to divide by: fewer than two equity points, or a curve whose
   * returns never vary. Zero is not a usable stand-in, because zero already reads as "no edge" — it
   * would score a perfectly steady winner the same as a strategy that never traded.
   */
  static calculateSharpeRatio(equityCurve: readonly Big[]): Big | null {
    const returns = PerformanceCalculator.#calculateReturns(equityCurve);
    if (returns.length === 0) {
      return null;
    }

    const mean = PerformanceCalculator.#mean(returns);
    const variance = returns.reduce((sum, value) => sum.plus(value.minus(mean).pow(2)), new Big(0)).div(returns.length);
    return variance.eq(0) ? null : mean.div(variance.sqrt());
  }

  /**
   * Calculates the unannualized Sortino ratio using zero as the target return.
   *
   * `null` when the curve has no downside deviation to divide by. Zero is not a usable stand-in: a
   * curve without a single losing candle would rank below one that lost money, inverting the
   * comparison this metric exists to make.
   */
  static calculateSortinoRatio(equityCurve: readonly Big[]): Big | null {
    const returns = PerformanceCalculator.#calculateReturns(equityCurve);
    if (returns.length === 0) {
      return null;
    }

    const downsideVariance = returns
      .reduce((sum, value) => sum.plus(value.lt(0) ? value.pow(2) : 0), new Big(0))
      .div(returns.length);
    return downsideVariance.eq(0) ? null : PerformanceCalculator.#mean(returns).div(downsideVariance.sqrt());
  }

  /**
   * Calculates the largest peak-to-trough portfolio decline as a positive percentage.
   */
  static calculateMaxDrawdown(equityCurve: readonly Big[]): Big {
    let peak: Big | undefined;
    let maxDrawdown = new Big(0);

    for (const value of equityCurve) {
      if (!peak || value.gt(peak)) {
        peak = value;
      }
      if (peak.gt(0)) {
        const drawdown = peak.minus(value).div(peak);
        if (drawdown.gt(maxDrawdown)) {
          maxDrawdown = drawdown;
        }
      }
    }

    return maxDrawdown.mul(100);
  }

  /**
   * Calculates win rate by pairing buy trades with subsequent sell trades into round-trip cycles.
   * A cycle is "won" when the volume-weighted average sell price exceeds the volume-weighted average buy price,
   * both after fees.
   */
  static calculateWinRate(trades: BacktestTrade[]): Big {
    const cycles = PerformanceCalculator.#buildCycles(trades);

    if (cycles.length === 0) {
      return new Big(0);
    }

    const wins = cycles.filter(c => c.sellAvgPrice.gt(c.buyAvgPrice)).length;
    return new Big(wins).div(cycles.length).mul(100);
  }

  /**
   * Calculates buy-and-hold return: percentage change from the first candle's open to the last candle's
   * close, the same two prices a strategy's own return is measured between.
   */
  static calculateBuyAndHoldReturn(candles: Candle[]): Big {
    const firstOpen = new Big(candles[0]?.open ?? 0);
    const lastClose = new Big(candles.at(-1)?.close ?? 0);

    return firstOpen.eq(0) ? firstOpen : lastClose.minus(firstOpen).div(firstOpen).mul(100);
  }

  /**
   * Calculates the longest consecutive win and loss streaks based on round-trip cycles.
   */
  static calculateStreaks(trades: BacktestTrade[]): {maxWinStreak: number; maxLossStreak: number} {
    const cycles = PerformanceCalculator.#buildCycles(trades);

    let maxWinStreak = 0;
    let maxLossStreak = 0;
    let currentWinStreak = 0;
    let currentLossStreak = 0;

    for (const cycle of cycles) {
      if (cycle.sellAvgPrice.gt(cycle.buyAvgPrice)) {
        currentWinStreak++;
        currentLossStreak = 0;
        maxWinStreak = Math.max(maxWinStreak, currentWinStreak);
      } else {
        currentLossStreak++;
        currentWinStreak = 0;
        maxLossStreak = Math.max(maxLossStreak, currentLossStreak);
      }
    }

    return {maxLossStreak, maxWinStreak};
  }

  /**
   * Buying again after a partial sale starts the next cycle, which takes over the unsold units at what
   * they cost. Dropping them would hide the loss on an expensive first buy behind a cheaper second one.
   */
  static #buildCycles(trades: BacktestTrade[]): {buyAvgPrice: Big; sellAvgPrice: Big}[] {
    const cycles: {buyAvgPrice: Big; sellAvgPrice: Big}[] = [];
    const none = {size: new Big(0), value: new Big(0)};
    let bought = none;
    let sold = none;

    const closeCycle = () => {
      if (sold.size.eq(0)) {
        return;
      }
      const buyAvgPrice = bought.value.div(bought.size);
      cycles.push({buyAvgPrice, sellAvgPrice: sold.value.div(sold.size)});
      const unsold = bought.size.minus(sold.size);
      bought = unsold.gt(0) ? {size: unsold, value: unsold.mul(buyAvgPrice)} : none;
      sold = none;
    };

    // A fee raises what a buy cost and lowers what a sell brought in.
    for (const {fee, price, side, size} of trades) {
      if (side === OrderSide.BUY) {
        closeCycle();
        bought = {size: bought.size.plus(size), value: bought.value.plus(price.mul(size)).plus(fee)};
      } else if (bought.size.gt(0)) {
        sold = {size: sold.size.plus(size), value: sold.value.plus(price.mul(size)).minus(fee)};
      }
    }
    closeCycle();

    return cycles;
  }

  static #calculateReturns(equityCurve: readonly Big[]): Big[] {
    const returns: Big[] = [];
    for (const [index, current] of equityCurve.entries()) {
      const previous = equityCurve[index - 1];
      if (!previous || previous.eq(0)) {
        continue;
      }
      returns.push(current.minus(previous).div(previous));
    }
    return returns;
  }

  static #mean(values: readonly Big[]): Big {
    return values.reduce((sum, value) => sum.plus(value), new Big(0)).div(values.length);
  }
}
