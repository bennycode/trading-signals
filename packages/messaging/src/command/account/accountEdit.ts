import type {AccountLifecycle} from '../../service/AccountLifecycle.js';
import {assertId} from '../../validation/assertId.js';

interface AccountEditResult {
  message: string;
  accountId?: number;
}

/*
 * Request Example: "1 API_KEY API_SECRET"
 * Format: "<id> <apiKey> <apiSecret>"
 */
export async function accountEdit(
  request: string,
  userId: string,
  lifecycle: Pick<AccountLifecycle, 'updateCredentials'>
): Promise<AccountEditResult> {
  const parts = request.trim().split(' ');

  if (parts.length !== 3) {
    return {message: 'Invalid format. Usage: /accountEdit <id> <apiKey> <apiSecret>'};
  }

  const [idStr = '', apiKey = '', apiSecret = ''] = parts;

  try {
    const accountId = assertId(idStr);
    const name = await lifecycle.updateCredentials(userId, accountId, apiKey, apiSecret);

    return {
      accountId,
      message: `Account "${name}" (ID: ${accountId}) updated successfully. Connection test passed.`,
    };
  } catch (error) {
    if (error instanceof Error) {
      return {message: `Error updating account: ${error.message}`};
    }
    return {message: 'Error updating account'};
  }
}
