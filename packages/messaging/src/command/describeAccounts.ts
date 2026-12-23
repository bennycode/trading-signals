import {Account, type AccountAttributes} from '../database/models/Account.js';
import {assertId} from '../validation/assertId.js';
import {getAccountOrError} from '../validation/getAccountOrError.js';

export const titleOf = (account: AccountAttributes) => `${account.name} (${account.isPaper ? 'Paper' : 'Live'})`;

/**
 * Describes the requested account, or every account of the user when none is named. Answers for a
 * broken account too, so that it does not hide what the others report.
 */
export async function describeAccounts(
  request: string,
  userId: string,
  describe: (account: AccountAttributes) => Promise<string>
) {
  const accounts = request.trim() ? [getAccountOrError(userId, assertId(request))] : Account.findByUserId(userId);
  if (accounts.length === 0) {
    return 'No accounts found';
  }
  const answers = accounts.map(async account => {
    try {
      return await describe(account);
    } catch (error) {
      return `**${titleOf(account)}**\nError: ${error instanceof Error ? error.message : 'The account could not be read'}`;
    }
  });
  return (await Promise.all(answers)).join('\n\n');
}
