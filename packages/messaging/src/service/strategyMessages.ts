import type {Fill} from '@typedtrader/exchange';
import {pairLabel} from '../command/strategy/pairLabel.js';
import type {StrategyAttributes} from '../database/models/Strategy.js';

/** Format a strategy-emitted text into the user-facing message string. */
export function formatStrategyMessage(strategyName: string, pair: string, text: string) {
  return `${strategyName} (${pair}): ${text}`;
}

/** What a strategy says, prefixed with which strategy on which pair says it. */
export function strategyMessage(row: StrategyAttributes, text: string): string {
  return formatStrategyMessage(row.strategyName, pairLabel(row), text);
}

export function fillMessage(row: StrategyAttributes, fill: Fill): string {
  return `Order Filled!\n\nStrategy: ${row.strategyName}\nPair: ${pairLabel(row)}\nSide: ${fill.side}\nPrice: ${fill.price}\nSize: ${fill.size}\nFee: ${fill.fee} ${fill.feeAsset}\nOrder ID: ${fill.order_id}`;
}

export function finishMessage(row: StrategyAttributes): string {
  return `Strategy finished and removed.\n\nID: ${row.id}\nStrategy: ${row.strategyName}\nPair: ${pairLabel(row)}`;
}

function failureMessage(row: StrategyAttributes, error: unknown, what: string, next: string): string {
  const reason = error instanceof Error ? error.message : String(error);
  return `Strategy ${what}.\n\nID: ${row.id}\nStrategy: ${row.strategyName}\nPair: ${pairLabel(row)}\nError: ${reason}\n\n${next}`;
}

/** Why a strategy stopped, or never started, with what the user can do about it. */
export function errorMessage(row: StrategyAttributes, error: unknown, what: string): string {
  return failureMessage(row, error, what, `Fix the cause, then start it again with /strategyStart ${row.id}`);
}

/** A strategy stopped on an error whose orders may still be live, since their cancel was not confirmed. */
export function unconfirmedStop(row: StrategyAttributes, error: unknown, stopError: unknown): string {
  return failureMessage(
    row,
    error,
    `stopped due to an error, but its orders could not be confirmed cancelled (${String(stopError)})`,
    `Check the open orders with /orderList ${row.accountId}, then remove it with /strategyRemove ${row.id}`
  );
}
