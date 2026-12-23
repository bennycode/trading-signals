import {isAccountStrategy} from 'trading-strategies';
import {Strategy} from '../../database/models/Strategy.js';
import {assertId} from '../../validation/assertId.js';
import {pairLabel} from './pairLabel.js';

export interface StrategyRemoveResult {
  message: string;
  strategyId?: number;
}

/**
 * Stops the strategy, its orders cancelled, before its row goes: a stop that fails keeps the row, so
 * the strategy can be removed again. Request Example: "5"
 */
export const strategyRemove = async (
  request: string,
  userId: string,
  stop: (strategyId: number) => Promise<void>
): Promise<StrategyRemoveResult> => {
  try {
    const strategyId = assertId(request);
    const row = Strategy.findByUserIdAndId(userId, strategyId);

    if (!row) {
      return {message: `Strategy with ID "${strategyId}" not found`};
    }

    await stop(strategyId);
    Strategy.destroy(strategyId);

    // They protect the holding whoever runs, but one nobody raises any more must not come as a surprise.
    const kept = isAccountStrategy(row.strategyName) ? '. Any stops it placed stay at the broker' : '';
    return {
      message: `Strategy "${strategyId}" (${row.strategyName} on ${pairLabel(row)}) removed successfully${kept}`,
      strategyId,
    };
  } catch (error) {
    if (error instanceof Error) {
      return {message: `Error removing strategy: ${error.message}`};
    }
    return {message: 'Error removing strategy'};
  }
};
