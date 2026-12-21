import type {AccountLifecycle} from '../../service/AccountLifecycle.js';
import {assertId} from '../../validation/assertId.js';

/*
 * Request Example: "MyAlpaca alpaca false API_KEY API_SECRET"
 * Trading212 example (last arg references an existing account for market data):
 *   "MyT212 Trading212 true API_KEY API_SECRET 1"
 * Format: "<name> <exchange> <isPaper> <apiKey> <apiSecret> [marketDataAccountId]"
 */
export async function accountAdd(request: string, userId: string, lifecycle: Pick<AccountLifecycle, 'add'>) {
  const parts = request.trim().split(/\s+/);

  if (parts.length !== 5 && parts.length !== 6) {
    return 'Invalid format. Usage: /accountAdd <name> <exchange> <isPaper> <apiKey> <apiSecret> [marketDataAccountId]';
  }

  const [name = '', exchange = '', isPaperStr = '', apiKey = '', apiSecret = '', marketDataAccountIdStr] = parts;

  if (!/^(true|false)$/i.test(isPaperStr)) {
    return 'Invalid account mode. Use true for paper trading or false for live trading.';
  }

  try {
    const id = await lifecycle.add({
      apiKey,
      apiSecret,
      exchange,
      isPaper: isPaperStr.toLowerCase() === 'true',
      marketDataAccountId: marketDataAccountIdStr === undefined ? null : assertId(marketDataAccountIdStr),
      name,
      userId,
    });

    return `Account created successfully with ID "${id}". Connection test passed.`;
  } catch (error) {
    if (error instanceof Error) {
      return `Error creating account: ${error.message}`;
    }
    return 'Error creating account';
  }
}
