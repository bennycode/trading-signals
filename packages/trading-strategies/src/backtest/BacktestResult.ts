import type {OrderSide} from '@typedtrader/exchange';
import type Big from 'big.js';
import type {OrderAdvice} from '../trader/TradingSessionTypes.js';

export interface BacktestTrade {
  /** The advice that triggered this trade. */
  advice: OrderAdvice;
  /** The fee paid for this trade (in counter currency). */
  fee: Big;
  /** The ISO timestamp of the candle that triggered this trade. */
  openTimeInISO: string;
  /** The price at which the trade was executed (in counter currency per unit of base). */
  price: Big;
  /** Whether this was a buy or sell order. */
  side: OrderSide;
  /** The quantity of the base asset traded. */
  size: Big;
}

export interface BacktestPerformanceSummary {
  /** What you'd earn just holding from the first open to the last processed close, as a percentage. */
  buyAndHoldReturnPercentage: Big;
  /** Final portfolio value in counter currency (base * lastClose + counter). */
  finalPortfolioValue: Big;
  /** Initial portfolio value in counter currency (base * firstOpen + counter). */
  initialPortfolioValue: Big;
  /** Largest peak-to-trough decline of the portfolio equity curve, as a positive percentage. */
  maxDrawdownPercentage: Big;
  /** Longest consecutive losing streak (round-trip cycles). */
  maxLossStreak: number;
  /** Longest consecutive winning streak (round-trip cycles). */
  maxWinStreak: number;
  /** Return on investment as a percentage (e.g. "12.5" means 12.5%). */
  returnPercentage: Big;
  /**
   * Mean candle-to-candle portfolio return divided by its standard deviation, or `null` when the
   * equity curve leaves no deviation to divide by.
   */
  sharpeRatio: Big | null;
  /**
   * Mean candle-to-candle portfolio return divided by its downside deviation, or `null` when the
   * equity curve never declined.
   */
  sortinoRatio: Big | null;
  /** Total number of trades (buys + sells). */
  totalTrades: number;
  /** Ratio of profitable round-trip cycles (buy followed by sell at a higher effective price). */
  winRate: Big;
}

export interface BacktestResult {
  /** Decisions that failed, so a strategy that threw is not mistaken for one that chose to wait. */
  failures: BacktestFailure[];
  /** Final amount of the base asset after the backtest. */
  finalBaseBalance: Big;
  /** Final amount of the counter asset after the backtest. */
  finalCounterBalance: Big;
  /** Initial amount of the base asset before the backtest. */
  initialBaseBalance: Big;
  /** Initial amount of the counter asset before the backtest. */
  initialCounterBalance: Big;
  /** Aggregated performance summary for the entire backtest run. */
  performance: BacktestPerformanceSummary;
  /** Profit or loss in counter currency. Compares the final portfolio value to the initial one, using the last processed candle's close price. */
  profitOrLoss: Big;
  /** Total fees paid across all trades (in counter currency). */
  totalFees: Big;
  /** Number of candles processed, fewer than given when a refused order ended the run. */
  totalCandles: number;
  /** All trades executed during the backtest. */
  trades: BacktestTrade[];
  /**
   * Advice refused for good, e.g. an order the instrument's rules can never allow. It ends the run,
   * as it stops a live strategy. Advice that only has to wait, e.g. for cash, is not listed: the
   * strategy keeps deciding, as it does live.
   */
  skippedAdvices: BacktestSkippedAdvice[];
}

/** A decision that failed, e.g. a strategy that threw. The run goes on to the next candle, as live. */
export interface BacktestFailure {
  /** The ISO timestamp of the candle the failure happened on. */
  openTimeInISO: string;
  reason: string;
}

export interface BacktestSkippedAdvice {
  /** The advice that could not be executed. */
  advice: OrderAdvice;
  /** The ISO timestamp of the candle on which the advice was skipped. */
  openTimeInISO: string;
  /** Why the order was not placed. */
  reason: string;
}
