import type {Trading212API} from './api/Trading212API.js';
import type {HistoryOrder} from './api/schema/HistoryOrderSchema.js';
import {Trading212OrderStatus} from './api/schema/OrderSchema.js';

export const isFill = (item: HistoryOrder) => item.order.status === Trading212OrderStatus.FILLED && item.fill;

/** A fill that can be reported under the order it belongs to. */
export const isIdentifiedFill = (item: HistoryOrder) => item.order.id != null && isFill(item);

/** How many pages of an instrument's history are read for the outcome of an order that stopped working. */
const HISTORY_PAGES = 3;

/**
 * Whether there is nothing more to wait for: the order filled, with the details of its fill, or was
 * cancelled, refused or replaced. A fill whose details have not arrived yet is looked for again.
 */
export const isOver = (item: HistoryOrder) =>
  Boolean(isFill(item)) ||
  item.order.status === Trading212OrderStatus.CANCELLED ||
  item.order.status === Trading212OrderStatus.REJECTED ||
  item.order.status === Trading212OrderStatus.REPLACED;

/** The outcomes of the orders that stopped working on one instrument, as far back as {@link HISTORY_PAGES} reach. */
export async function lookUpOutcomes(
  api: Pick<Trading212API, 'getHistoryOrdersPage'>,
  ticker: string,
  ids: ReadonlySet<number>
) {
  const outcomes: HistoryOrder[] = [];
  let nextPath: string | undefined;
  for (let page = 0; page < HISTORY_PAGES; page++) {
    const {items, nextPagePath} = await api.getHistoryOrdersPage(nextPath ? {nextPath} : {ticker});
    outcomes.push(
      ...items.filter(item => item.order.id !== null && item.order.id !== undefined && ids.has(item.order.id))
    );
    if (outcomes.length === ids.size || !nextPagePath) {
      break;
    }
    nextPath = nextPagePath;
  }
  return outcomes;
}
