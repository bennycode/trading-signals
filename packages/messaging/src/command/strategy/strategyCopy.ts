import {TradingPair} from '@typedtrader/exchange';
import {isAccountStrategy} from 'trading-strategies';
import {Strategy, type StrategyAttributes} from '../../database/models/Strategy.js';
import {addStrategy} from '../../service/addStrategy.js';
import {assertId} from '../../validation/assertId.js';

export interface StrategyCopyResult {
  message: string;
  strategy?: StrategyAttributes;
}

/*
 * Chat command example: "/strategyCopy 5 2 BTC,USD"
 * The MessagingPlatform strips the command name, so `request` only contains the args.
 * Args format: "<sourceStrategyId> <targetAccountId> <targetPair>"
 * Args example: "5 2 BTC,USD"
 */
export const strategyCopy = async (request: string, userId: string): Promise<StrategyCopyResult> => {
  const parts = request.trim().split(/\s+/).filter(Boolean);

  if (parts.length !== 3) {
    return {
      message:
        'Invalid format. Usage: /strategyCopy <sourceStrategyId> <targetAccountId> <targetPair>\nExample: /strategyCopy 5 2 BTC,USD',
    };
  }

  const [sourceIdStr = '', targetAccountIdStr = '', pairStr = ''] = parts;

  let pair: TradingPair;
  try {
    pair = TradingPair.fromString(pairStr, ',');
  } catch {
    return {message: 'Invalid pair format. Use BASE,COUNTER (e.g., BTC,USD).'};
  }

  try {
    const sourceId = assertId(sourceIdStr);
    const source = Strategy.findByUserIdAndId(userId, sourceId);
    if (!source) {
      return {message: `Strategy with ID "${sourceId}" not found`};
    }

    if (isAccountStrategy(source.strategyName)) {
      return {message: 'A strategy that trades a whole account cannot be copied. Add a new one with /strategyAdd.'};
    }

    /*
     * Validate the source strategy is still instantiable before persisting a copy
     * that StrategyMonitor would otherwise fail to start.
     */
    let parsedConfig: unknown;
    try {
      parsedConfig = JSON.parse(source.config);
    } catch {
      return {message: `Source strategy ${sourceId} has invalid config JSON and cannot be copied.`};
    }
    const {account, row} = addStrategy(userId, {
      accountId: assertId(targetAccountIdStr),
      config: parsedConfig,
      pair,
      strategyName: source.strategyName,
    });

    return {
      message: `Strategy copied (ID: ${row.id})\nSource: ${sourceId} (${source.strategyName} on ${source.pair})\nStrategy: ${source.strategyName}\nPair: ${row.pair}\nAccount: ${account.name}`,
      strategy: row,
    };
  } catch (error) {
    if (error instanceof Error) {
      return {message: `Error copying strategy: ${error.message}`};
    }
    return {message: 'Error copying strategy'};
  }
};
