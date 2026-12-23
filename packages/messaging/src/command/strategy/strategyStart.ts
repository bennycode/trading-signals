import {Strategy, type StrategyAttributes} from '../../database/models/Strategy.js';
import type {StrategyStatus} from '../../service/StrategyMonitor.js';
import {assertId} from '../../validation/assertId.js';
import {pairLabel} from './pairLabel.js';

interface StrategyStarter {
  statusOf: (strategyId: number) => StrategyStatus;
  subscribeToStrategy: (row: StrategyAttributes) => Promise<void>;
}

/**
 * Brings back a strategy that stopped on an error or never started, once its cause is fixed. Only a
 * restart of the bot would start it otherwise. Request Example: "5"
 */
export const strategyStart = async (request: string, userId: string, monitor: StrategyStarter): Promise<string> => {
  try {
    const strategyId = assertId(request);
    const row = Strategy.findByUserIdAndId(userId, strategyId);

    if (!row) {
      return `Strategy with ID "${strategyId}" not found`;
    }

    const name = `Strategy "${strategyId}" (${row.strategyName} on ${pairLabel(row)})`;
    const status = monitor.statusOf(strategyId);
    if (status === 'stuck') {
      return `${name} still has orders that could not be confirmed cancelled. Remove it with /strategyRemove ${strategyId}`;
    }
    if (status !== 'stopped') {
      return `${name} is already ${status}`;
    }

    await monitor.subscribeToStrategy(row);
    return monitor.statusOf(strategyId) === 'running' ? `${name} started` : `${name} did not start`;
  } catch (error) {
    if (error instanceof Error) {
      return `Error starting strategy: ${error.message}`;
    }
    return 'Error starting strategy';
  }
};
