import {Trading212Broker, type TradingPair} from '@typedtrader/exchange';
import {createAccountStrategy, createStrategy, isAccountStrategy} from 'trading-strategies';
import type {AccountAttributes} from '../database/models/Account.js';
import {Strategy} from '../database/models/Strategy.js';
import {ACCOUNT_WIDE} from '../command/strategy/pairLabel.js';
import {getAccountOrError} from '../validation/getAccountOrError.js';

export interface StrategySetup {
  accountId: number;
  config: unknown;
  /** Left out for a strategy that picks its own instruments on the account. */
  pair?: TradingPair | undefined;
  strategyName: string;
}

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

/** Stores a strategy, without starting it, once its account, pair and config are known to fit it. */
export function addStrategy(userId: string, {accountId, config, pair, strategyName}: StrategySetup) {
  const account = getAccountOrError(userId, accountId);
  if (isAccountStrategy(strategyName)) {
    if (pair) {
      throw new Error(`"${strategyName}" picks its own instruments, so it takes no pair.`);
    }
    assertAccountStrategyFits(strategyName, account, config);
  } else {
    if (!pair) {
      throw new Error(`"${strategyName}" trades one pair, so it needs one.`);
    }
    // Creating it is what checks the name and the config.
    createStrategy(strategyName, config);
  }
  const row = Strategy.create({
    accountId: account.id,
    config: JSON.stringify(config),
    pair: pair?.asString(',') ?? ACCOUNT_WIDE,
    strategyName,
  });
  return {account, row};
}
