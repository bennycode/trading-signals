import {Account} from '../../database/models/Account.js';
import {Strategy} from '../../database/models/Strategy.js';
import {formatTelegramTable} from '../formatTable.js';
import type {StrategyStatus} from '../../service/StrategyMonitor.js';
import {pairLabel} from './pairLabel.js';

export const strategyList = async (userId: string, statusOf: (strategyId: number) => StrategyStatus) => {
  try {
    const accounts = Account.findByUserId(userId);
    const accountNames = new Map(accounts.map(account => [account.id, account.name]));
    const accountIds = accounts.map(a => a.id);
    const strategies = Strategy.findByAccountIds(accountIds);

    if (strategies.length === 0) {
      return 'No strategies';
    }

    return formatTelegramTable(`Strategies: ${strategies.length}`, strategies, [
      {align: 'right', header: 'ID', value: s => String(s.id)},
      {header: 'Strategy', value: s => s.strategyName.replace('@typedtrader/strategy-', '')},
      {header: 'Status', value: s => statusOf(s.id)},
      {header: 'Account', value: s => accountNames.get(s.accountId) ?? ''},
      {header: 'Pair', value: pairLabel},
    ]);
  } catch (error) {
    if (error instanceof Error) {
      return `Error listing strategies: ${error.message}`;
    }
    return 'Error listing strategies';
  }
};
