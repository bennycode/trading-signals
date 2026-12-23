import Big from 'big.js';
import {Account} from '../../database/models/Account.js';
import {Watch} from '../../database/models/Watch.js';
import {formatTelegramTable} from '../formatTable.js';

/** A percentage of a price has far more decimals than anyone reads, and they push the table into a second line. */
function displayPrice(alertPrice: string, baselinePrice: string): string {
  const quoted = baselinePrice.split('.')[1]?.length ?? 0;
  return new Big(new Big(alertPrice).toFixed(quoted + 2)).toFixed();
}

export const watchList = async (userId: string) => {
  try {
    const accounts = Account.findByUserId(userId);
    const accountIds = accounts.map(a => a.id);
    const watches = Watch.findByAccountIds(accountIds);

    if (watches.length === 0) {
      return 'No active watches';
    }

    return formatTelegramTable(`Active watches: ${watches.length}`, watches, [
      {align: 'right', header: 'ID', value: w => String(w.id)},
      {header: 'Pair', value: w => w.pair},
      {header: 'Baseline', value: w => w.baselinePrice},
      {
        header: 'Alert',
        value: w => {
          const dirSymbol = w.thresholdDirection === 'up' ? '+' : '-';
          const suffix = w.thresholdType === 'percent' ? '%' : '';
          return `${dirSymbol}${w.thresholdValue}${suffix} (${displayPrice(w.alertPrice, w.baselinePrice)})`;
        },
      },
      {header: 'Every', value: w => `${Math.round(w.intervalMs / 60000)}m`},
    ]);
  } catch (error) {
    if (error instanceof Error) {
      return `Error listing watches: ${error.message}`;
    }
    return 'Error listing watches';
  }
};
