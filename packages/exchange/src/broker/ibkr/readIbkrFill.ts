import {ms} from 'ms';
import type {Fill} from '../Broker.js';
import type {IbkrAPI} from './api/IbkrAPI.js';
import {IbkrBrokerMapper} from './IbkrBrokerMapper.js';
import {mergeFills} from './ibkrFills.js';
import {getCompleteIbkrLiveOrders} from './IbkrLiveOrders.js';

/** How long a filled order's executions may take to reach the trades feed. */
export const FILL_PROPAGATION_TIMEOUT_MS = ms('90s');

/** How often the trades feed is re-asked in the meantime. */
export const FILL_PROPAGATION_POLL_MS = ms('3s');

/**
 * IBKR splits a single order into one trade per execution, so the fills are merged back into
 * one: quantity-weighted average price, summed size and summed commission.
 *
 * Nothing is returned while the order is still working. A partially filled order already has
 * executions in `getTrades()`, and reporting those as the fill would break the
 * {@link Broker.getFillByOrderId} contract of `undefined` until an order is done — a caller
 * would read a four-share order as filled on its first share.
 *
 * A filled order's executions can lag in the trades feed by a minute or two after IBKR already
 * reports the order `Filled` — a live overnight fill showed up there about ninety seconds late.
 * Returning `undefined` in that window is not just a late answer: a caller that then checks the
 * open orders finds the order gone and reads "filled but no fill" as cancelled. So a `Filled`
 * order is re-asked until its executions land. A cancelled or rejected order is not: it has no
 * executions coming, and polling for them would hang every such call to the timeout.
 */
export async function readIbkrFill(
  api: IbkrAPI,
  orderId: string,
  getFills: () => Promise<Fill[]>
): Promise<Fill | undefined> {
  const orders = await getCompleteIbkrLiveOrders(api);
  const order = orders.find(candidate => String(candidate.orderId) === orderId);

  if (order && IbkrBrokerMapper.isLiveOrder(order)) {
    return undefined;
  }

  // A listed order that is done but not filled has no execution to wait for.
  if (order && order.status !== 'Filled') {
    return undefined;
  }

  const readFill = async () => mergeFills((await getFills()).filter(fill => fill.order_id === orderId));

  // Only a confirmed fill is worth waiting on; an order aged out of the list gets a single read.
  if (order?.status !== 'Filled') {
    return readFill();
  }

  const deadline = Date.now() + FILL_PROPAGATION_TIMEOUT_MS;
  for (;;) {
    const fill = await readFill();
    if (fill || Date.now() >= deadline) {
      return fill;
    }
    await new Promise(resolve => setTimeout(resolve, FILL_PROPAGATION_POLL_MS));
  }
}
