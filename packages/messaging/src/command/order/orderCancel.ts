import {getAccountBrokerClient} from '../../broker/getAccountBrokerClient.js';
import {assertId} from '../../validation/assertId.js';
import {getAccountOrError} from '../../validation/getAccountOrError.js';
import {kindOf, shortIdOf, sizeOf} from './describeOrder.js';

/*
 * Request Example: "1 61e69015"
 * Format: "<accountId> <orderId>"
 */
export const orderCancel = async (request: string, userId: string) => {
  try {
    const [accountId, orderId, ...rest] = request.trim().split(/\s+/);
    if (!accountId || !orderId || rest.length > 0) {
      return 'Name the account and the order: /orderCancel <accountId> <orderId>. /orderList shows both.';
    }

    const account = getAccountOrError(userId, assertId(accountId));
    const broker = getAccountBrokerClient(account);
    const matches = (await broker.listOpenOrders()).filter(order => [order.id, shortIdOf(order)].includes(orderId));
    const [order] = matches;
    if (!order) {
      return `No open order "${orderId}" on "${account.name}"`;
    }
    if (matches.length > 1) {
      return `Several orders start with "${orderId}". Use a full ID: ${matches.map(match => match.id).join(', ')}`;
    }

    await broker.cancelOrderById(order.pair, order.id);
    // Not "cancelled": the order may still have filled before the request arrived.
    return `Asked the broker to cancel ${kindOf(order)} of ${sizeOf(order)} ${order.pair.base} on "${account.name}"`;
  } catch (error) {
    return `Error cancelling order: ${error instanceof Error ? error.message : 'Unknown error'}`;
  }
};
