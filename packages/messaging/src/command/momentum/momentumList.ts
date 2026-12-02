import {Account} from '../../database/models/Account.js';
import {MomentumPortfolio} from '../../database/models/MomentumPortfolio.js';
import {formatTelegramTable} from '../formatTable.js';

export const momentumList = (userId: string) => {
  try {
    const portfolios = MomentumPortfolio.findByUserId(userId);
    if (portfolios.length === 0) {
      return 'No momentum portfolios. Use /momentumAdd to create one.';
    }

    const accountNames = new Map(Account.findByUserId(userId).map(account => [account.id, account.name]));

    return formatTelegramTable(`Momentum portfolios: ${portfolios.length}`, portfolios, [
      {align: 'right', header: 'ID', value: row => String(row.id)},
      {header: 'Account', value: row => accountNames.get(row.accountId) ?? `#${row.accountId}`},
      {align: 'right', header: 'Top', value: row => String(row.topN)},
      {align: 'right', header: 'Floor', value: row => `${row.atrMultiple}x`},
      {header: 'State', value: row => (row.enabled ? 'on' : 'off')},
      /* The window it last traded, which is what tells a stalled portfolio from an idle one. */
      {header: 'Traded', value: row => row.lastWindow ?? 'never'},
    ]);
  } catch (error) {
    return `Error listing momentum portfolios: ${error instanceof Error ? error.message : 'unknown'}`;
  }
};
