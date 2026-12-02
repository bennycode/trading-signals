import {MomentumPortfolio} from '../../database/models/MomentumPortfolio.js';
import {assertId} from '../../validation/assertId.js';
import {getAccountOrError} from '../../validation/getAccountOrError.js';

/**
 * Switches a momentum portfolio on or off.
 *
 * Off is the switch that matters: it is how a portfolio is stopped without deleting the row, and it
 * takes effect on the next tick rather than mid-rebalance, so a run already placing orders finishes.
 */
// Request Example: "3"
export const setMomentumEnabled = (request: string, userId: string, enabled: boolean) => {
  try {
    const id = assertId(request);
    const portfolio = MomentumPortfolio.findByPk(id);
    if (!portfolio || portfolio.userId !== userId) {
      return `No momentum portfolio with id ${id}.`;
    }
    /* Ownership of the account, not just of the row: enabling it is what lets it trade. */
    const account = getAccountOrError(userId, portfolio.accountId);

    if (portfolio.enabled === enabled) {
      return `Momentum portfolio ${id} is already ${enabled ? 'on' : 'off'}.`;
    }
    MomentumPortfolio.setEnabled(id, enabled);

    if (!enabled) {
      return `Momentum portfolio ${id} is off. A rebalance already in flight will finish.`;
    }

    return [
      `Momentum portfolio ${id} is on, trading ${account.name}${account.isPaper ? ' (paper)' : ' — LIVE'}.`,
      '',
      `It holds the top ${portfolio.topN} of the S&P 500 by 12-1 momentum, equal weighted, rebalanced monthly.`,
      'The next rebalance sells everything in the account that is not in the ranking.',
      portfolio.lastWindow === null
        ? 'It has never traded, so the first rebalance runs within the hour.'
        : `It last traded ${portfolio.lastWindow}.`,
    ].join('\n');
  } catch (error) {
    if (error instanceof Error && error.message === 'Invalid ID') {
      return `Usage: /momentum${enabled ? 'Enable' : 'Disable'} <id> — see /momentumList for the ids.`;
    }
    return `Error: ${error instanceof Error ? error.message : 'unknown'}`;
  }
};
