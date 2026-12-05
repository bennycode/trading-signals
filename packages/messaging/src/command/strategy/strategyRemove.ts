import {Strategy} from '../../database/models/Strategy.js';
import {assertId} from '../../validation/assertId.js';
import {getAccountOrError} from '../../validation/getAccountOrError.js';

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
    const row = Strategy.findByPk(strategyId);

    if (!row) {
      return {message: `Strategy with ID "${strategyId}" not found`};
    }

    // Security: verify the strategy's account belongs to the user
    getAccountOrError(userId, row.accountId);

    await stop(strategyId);
    Strategy.destroy(strategyId);

    return {
      message: `Strategy "${strategyId}" (${row.strategyName} on ${row.pair}) removed successfully`,
      strategyId,
    };
  } catch (error) {
    if (error instanceof Error) {
      return {message: `Error removing strategy: ${error.message}`};
    }
    return {message: 'Error removing strategy'};
  }
};
