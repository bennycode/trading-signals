import type {Fill} from '@typedtrader/exchange';
import type {StrategyAttributes} from '../database/models/Strategy.js';

/** Format a strategy-emitted text into the user-facing message string. */
export function formatStrategyMessage(strategyName: string, pair: string, text: string) {
  return `${strategyName} (${pair}): ${text}`;
}

/** What a strategy says, prefixed with which strategy on which pair says it. */
export function strategyMessage(row: StrategyAttributes, text: string): string {
  return formatStrategyMessage(row.strategyName, row.pair, text);
}

export function fillMessage(row: StrategyAttributes, fill: Fill): string {
  return `Order Filled!\n\nStrategy: ${row.strategyName}\nPair: ${row.pair}\nSide: ${fill.side}\nPrice: ${fill.price}\nSize: ${fill.size}\nFee: ${fill.fee} ${fill.feeAsset}\nOrder ID: ${fill.order_id}`;
}

export function finishMessage(row: StrategyAttributes): string {
  return `Strategy finished and removed.\n\nID: ${row.id}\nStrategy: ${row.strategyName}\nPair: ${row.pair}`;
}

/** Why a strategy stopped, or never started, with what the user can do about it. */
export function errorMessage(row: StrategyAttributes, error: Error, what = 'stopped due to an error'): string {
  return `Strategy ${what}.\n\nID: ${row.id}\nStrategy: ${row.strategyName}\nPair: ${row.pair}\nError: ${error.message}\n\nFix the cause and restart it when ready.`;
}
