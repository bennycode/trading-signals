import {Trading212Broker, TradingPair} from '@typedtrader/exchange';
import type {AccountAttributes} from '../../database/models/Account.js';
import {
  createAccountStrategy,
  createStrategy,
  getAccountStrategyNames,
  getStrategyNames,
  isAccountStrategy,
} from 'trading-strategies';
import {Strategy, type StrategyAttributes} from '../../database/models/Strategy.js';
import {assertId} from '../../validation/assertId.js';
import {getAccountOrError} from '../../validation/getAccountOrError.js';

export interface StrategyAddResult {
  message: string;
  strategy?: StrategyAttributes;
}

/** Stored in place of a pair by strategies that trade many instruments on their account. */
export const ACCOUNT_WIDE = '*';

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
    const accountId = assertId(accountIdStr);
    const account = getAccountOrError(userId, accountId);

    // Validate strategy name and config by attempting to create it
    createStrategy(strategyName, config);

    const pairString = pair.asString(',');
    const row = Strategy.create({
      accountId: account.id,
      config: configJson,
      pair: pairString,
      strategyName,
    });

    return {
      message: `Strategy created (ID: ${row.id})\nStrategy: ${strategyName}\nPair: ${pairString}\nAccount: ${account.name}`,
      strategy: row,
    };
  } catch (error) {
    if (error instanceof Error) {
      return {message: `Error creating strategy: ${error.message}`};
    }
    return {message: 'Error creating strategy'};
  }
};

/**
 * Throws, with a message for the user, unless the account strategy can run on the account with this
 * config. Any broker will do: each names instruments by their market symbols (`AAPL/USD`), whatever its
 * own names are. One without market data of its own needs the account it borrows them from.
 */
export function assertAccountStrategyFits(
  strategyName: string,
  account: Pick<AccountAttributes, 'exchange' | 'marketDataAccountId' | 'name'>,
  config: unknown
): void {
  if (account.exchange === Trading212Broker.NAME && account.marketDataAccountId === null) {
    throw new Error(
      `"${account.name}" has no market-data account any more. Add it again with /accountAdd to link one.`
    );
  }
  // Validates the config the same way it will be read when the strategy starts.
  createAccountStrategy(strategyName, {config, id: 'new'});
}

/** "<strategyName> <accountId> [configJSON]": the strategy picks its own instruments. */
function addAccountStrategy(parts: string[], userId: string): StrategyAddResult {
  const [strategyName = '', accountIdStr = '', ...configParts] = parts;
  const configJson = configParts.length > 0 ? configParts.join(' ') : '{}';
  try {
    const config: unknown = JSON.parse(configJson);
    const account = getAccountOrError(userId, assertId(accountIdStr));
    assertAccountStrategyFits(strategyName, account, config);
    const row = Strategy.create({accountId: account.id, config: configJson, pair: ACCOUNT_WIDE, strategyName});
    return {
      message: `Strategy created (ID: ${row.id})\nStrategy: ${strategyName}\nAccount: ${account.name}`,
      strategy: row,
    };
  } catch (error) {
    return {message: `Error creating strategy: ${error instanceof Error ? error.message : String(error)}`};
  }
}
