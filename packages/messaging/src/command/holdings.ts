import {OrderPosition, type Holding} from '@typedtrader/exchange';
import Big from 'big.js';
import {getAccountBrokerClient} from '../broker/getAccountBrokerClient.js';
import {Account, type AccountAttributes} from '../database/models/Account.js';
import {assertId} from '../validation/assertId.js';
import {getAccountOrError} from '../validation/getAccountOrError.js';
import {formatTelegramTable} from './formatTable.js';

interface Row {
  amount: string;
  /** Unsigned, so a short's profit and its percentage share a sign. */
  cost: Big | undefined;
  name: string;
  profit: Big | undefined;
  value: Big | undefined;
}

const UNKNOWN = '?';

const signed = (value: Big, digits: number) => `${value.gt(0) ? '+' : ''}${value.toFixed(digits)}`;

/** Trims the many decimals of a fractional share, without rounding a sliver of a coin to nothing. */
function formatSize({position, size}: Holding) {
  const exact = new Big(size);
  const short = exact.lt(1) ? exact.prec(4) : exact.round(4);
  return `${position === OrderPosition.SHORT ? '-' : ''}${short.toFixed()}`;
}

function toRow(holding: Holding): Row {
  const value = holding.value === undefined ? undefined : new Big(holding.value);
  const cost = holding.costBasis === undefined ? undefined : new Big(holding.costBasis);
  return {
    amount: formatSize(holding),
    cost: cost?.abs(),
    name: holding.symbol,
    profit: value && cost && value.minus(cost),
    value,
  };
}

/** Unknown as soon as one part is, since a sum that skips a position reads like the whole account. */
function sum(values: (Big | undefined)[]) {
  return values.reduce((total, value) => total && value && total.plus(value), new Big(0));
}

function formatTable(account: AccountAttributes, currency: string, holdings: Holding[]) {
  const rows = holdings.map(toRow).sort((a, b) => (b.value ?? new Big(0)).cmp(a.value ?? 0));
  const total: Row = {
    amount: '',
    cost: sum(rows.map(row => row.cost)),
    name: 'Total',
    profit: sum(rows.map(row => row.profit)),
    value: sum(rows.map(row => row.value)),
  };

  return formatTelegramTable(`${titleOf(account)}, ${currency}`, rows.length > 1 ? [...rows, total] : rows, [
    {header: 'Symbol', value: row => row.name},
    {align: 'right', header: 'Amount', value: row => row.amount},
    {align: 'right', header: 'Value', value: row => row.value?.toFixed(2) ?? UNKNOWN},
    {align: 'right', header: 'Profit', value: row => (row.profit ? signed(row.profit, 2) : UNKNOWN)},
    {
      align: 'right',
      header: '%',
      value: ({cost, profit}) => (profit && cost?.gt(0) ? signed(profit.div(cost).times(100), 1) : UNKNOWN),
    },
  ]);
}

const titleOf = (account: AccountAttributes) => `${account.name} (${account.isPaper ? 'Paper' : 'Live'})`;

/** Answers for a broken account too, so that it does not hide what the others hold. */
async function describeAccount(account: AccountAttributes) {
  try {
    const holdings = await getAccountBrokerClient(account).listHoldings();
    if (holdings.length === 0) {
      return `**${titleOf(account)}**\nNo holdings`;
    }
    // Amounts in different currencies cannot share a total.
    return [...Map.groupBy(holdings, holding => holding.currency)]
      .map(([currency, group]) => formatTable(account, currency, group))
      .join('\n\n');
  } catch (error) {
    return `**${titleOf(account)}**\nError: ${error instanceof Error ? error.message : 'Holdings could not be read'}`;
  }
}

/*
 * Request Example: "" or "1"
 * Format: "[accountId]"
 */
export const holdings = async (request: string, userId: string) => {
  try {
    const accounts = request.trim() ? [getAccountOrError(userId, assertId(request))] : Account.findByUserId(userId);
    if (accounts.length === 0) {
      return 'No accounts found';
    }
    return (await Promise.all(accounts.map(describeAccount))).join('\n\n');
  } catch (error) {
    return `Error listing holdings: ${error instanceof Error ? error.message : 'Unknown error'}`;
  }
};
