import type {AccountLifecycle} from '../../service/AccountLifecycle.js';
import {assertId} from '../../validation/assertId.js';

// Request Example: "1"
export const marketDataRemove = async (
  request: string,
  userId: string,
  lifecycle: Pick<AccountLifecycle, 'removeMarketData'>
) => {
  try {
    const sourceId = assertId(request);
    const provider = lifecycle.removeMarketData(userId, sourceId);
    return `Market data source "${provider}" (ID: ${sourceId}) removed. Strategies on instruments only it had prices for no longer get any.`;
  } catch (error) {
    return `Error removing market data source: ${error instanceof Error ? error.message : String(error)}`;
  }
};
