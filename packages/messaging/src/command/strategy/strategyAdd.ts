import {TradingPair} from '@typedtrader/exchange';
import {getAccountStrategyNames, getStrategyNames, isAccountStrategy} from 'trading-strategies';
import type {StrategyAttributes} from '../../database/models/Strategy.js';
import {addStrategy} from '../../service/addStrategy.js';
import {assertId} from '../../validation/assertId.js';
import {pairLabel} from './pairLabel.js';

export interface StrategyAddResult {
  message: string;
  strategy?: StrategyAttributes;
}

/*
 * Request Example: "/strategyAdd @typedtrader/strategy-momentum-portfolio 1 {"dryRun":true}"
 * Request Example: "/strategyAdd @typedtrader/strategy-buy-once 1 SHOP,USD"
 * Request Example: "/strategyAdd @typedtrader/strategy-buy-once 1 SHOP,USD {"buyAt":"150"}"
 * Format: "<strategyName> <accountId> <pair> [configJSON]"
 */
export const strategyAdd = async (request: string, userId: string): Promise<StrategyAddResult> => {
  const parts = request.trim().split(' ');
  if (isAccountStrategy(parts[0] ?? '')) {
    return addAccountStrategy(parts, userId);
  }

  if (parts.length < 3) {
    return {
      message: `Invalid format. Usage: /strategyAdd <strategyName> <accountId> <pair> [configJSON]\nExample: /strategyAdd @typedtrader/strategy-buy-once 1 SHOP,USD\nAvailable strategies: ${[...getStrategyNames(), ...getAccountStrategyNames()].join(', ')}`,
    };
  }

  const [strategyName = '', accountIdStr = '', pairStr = '', ...configParts] = parts;

  // Validate pair format early
  let pair: TradingPair;
  try {
    pair = TradingPair.fromString(pairStr, ',');
  } catch {
    return {message: 'Invalid pair format. Use BASE,COUNTER (e.g., SHOP,USD).'};
  }

  const configJson = configParts.length > 0 ? configParts.join(' ') : '{}';
  let config: unknown;
  try {
    config = JSON.parse(configJson);
  } catch {
    return {message: 'Invalid config JSON. Provide valid JSON or omit for default config.'};
  }

  try {
    const {account, row} = addStrategy(userId, {accountId: assertId(accountIdStr), config, pair, strategyName});

    return {
      message: `Strategy created (ID: ${row.id})\nStrategy: ${strategyName}\nPair: ${row.pair}\nAccount: ${account.name}`,
      strategy: row,
    };
  } catch (error) {
    if (error instanceof Error) {
      return {message: `Error creating strategy: ${error.message}`};
    }
    return {message: 'Error creating strategy'};
  }
};

/** "<strategyName> <accountId> [configJSON]": the strategy picks its own instruments. */
function addAccountStrategy(parts: string[], userId: string): StrategyAddResult {
  const [strategyName = '', accountIdStr = '', ...configParts] = parts;
  const configJson = configParts.length > 0 ? configParts.join(' ') : '{}';
  try {
    const config: unknown = JSON.parse(configJson);
    const {account, row} = addStrategy(userId, {accountId: assertId(accountIdStr), config, strategyName});
    return {
      message: `Strategy created (ID: ${row.id})\nStrategy: ${strategyName}\nPair: ${pairLabel(row)}\nAccount: ${account.name}`,
      strategy: row,
    };
  } catch (error) {
    return {message: `Error creating strategy: ${error instanceof Error ? error.message : String(error)}`};
  }
}
