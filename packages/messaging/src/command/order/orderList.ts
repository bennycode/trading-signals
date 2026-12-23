import {getAccountBrokerClient} from '../../broker/getAccountBrokerClient.js';
import type {AccountAttributes} from '../../database/models/Account.js';
import {describeAccounts, titleOf} from '../describeAccounts.js';
import {formatTelegramTable} from '../formatTable.js';
import {kindOf, priceOf, shortIdOf, sizeOf} from './describeOrder.js';

async function describeOrders(account: AccountAttributes) {
  const orders = await getAccountBrokerClient(account).listOpenOrders();
  if (orders.length === 0) {
    return `**${titleOf(account)}**\nNo open orders`;
  }
  const table = formatTelegramTable(titleOf(account), orders, [
    {header: 'ID', value: shortIdOf},
    {header: 'Pair', value: order => order.pair.asString('/')},
    {header: 'Order', value: kindOf},
    {align: 'right', header: 'Size', value: sizeOf},
    {header: 'Price', value: priceOf},
  ]);
  return `${table}\nCancel one with /orderCancel ${account.id} <ID>`;
}

/*
 * Request Example: "" or "1"
 * Format: "[accountId]"
 */
export const orderList = async (request: string, userId: string) => {
  try {
    return await describeAccounts(request, userId, describeOrders);
  } catch (error) {
    return `Error listing orders: ${error instanceof Error ? error.message : 'Unknown error'}`;
  }
};
