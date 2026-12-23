import {isAccountStrategy} from 'trading-strategies';
import {Strategy} from '../../database/models/Strategy.js';
import type {AccountLifecycle} from '../../service/AccountLifecycle.js';
import {assertId} from '../../validation/assertId.js';

// Request Example: "1"
export const accountRemove = async (request: string, userId: string, lifecycle: Pick<AccountLifecycle, 'remove'>) => {
  try {
    const accountId = assertId(request);
    const keepsStops = Strategy.findByAccountIds([accountId]).some(row => isAccountStrategy(row.strategyName));
    const name = await lifecycle.remove(userId, accountId);

    return `Account "${name}" (ID: ${accountId}) removed successfully${keepsStops ? '. Any stops its strategies placed on holdings stay at the broker' : ''}`;
  } catch (error) {
    if (error instanceof Error) {
      return `Error removing account: ${error.message}`;
    }
    return 'Error removing account';
  }
};
