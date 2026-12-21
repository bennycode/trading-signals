import type {AccountLifecycle} from '../../service/AccountLifecycle.js';
import {assertId} from '../../validation/assertId.js';

// Request Example: "1"
export const accountRemove = async (request: string, userId: string, lifecycle: Pick<AccountLifecycle, 'remove'>) => {
  try {
    const accountId = assertId(request);
    const name = await lifecycle.remove(userId, accountId);

    return `Account "${name}" (ID: ${accountId}) removed successfully`;
  } catch (error) {
    if (error instanceof Error) {
      return `Error removing account: ${error.message}`;
    }
    return 'Error removing account';
  }
};
