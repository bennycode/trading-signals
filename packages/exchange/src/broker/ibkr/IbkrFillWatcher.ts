import {randomUUID} from 'node:crypto';
import type {Fill} from '../Broker.js';
import {TradingPair} from '../TradingPair.js';
import type {IbkrAPI} from './api/IbkrAPI.js';
import type {IbkrTrade} from './api/schema/TradeSchema.js';
import {IbkrBrokerMapper} from './IbkrBrokerMapper.js';
import {mergeFills, toExecutionKey} from './ibkrFills.js';

export interface IbkrFillWatcher {
  stop: () => void;
}

/**
 * Polls for executions and reports each completed order once.
 *
 * The Web API does offer a WebSocket, but it needs its own session handshake and re-subscribes on
 * every reconnect; polling the trades endpoint covers the same ground for a strategy that places
 * an order and waits for its fill. Only executions seen after the first poll are reported, so a
 * fresh watcher does not replay the day's history as if it had just happened.
 *
 * An order is reported when IBKR no longer lists it as working, with its executions merged. IBKR
 * fills a four-share order as one share and then three, and the consumer contract removes the
 * pending order on the first fill it is handed, so emitting each execution separately would hand
 * a strategy one share and drop the other three.
 */
export async function startIbkrFillWatcher(input: {
  api: IbkrAPI;
  emit: (fill: Fill) => void;
  getFeeAsset: (pair: TradingPair) => Promise<string>;
  getQuoteCurrency: (conid: string | number | null | undefined) => Promise<string>;
  isStillWorking: (orderId: string) => Promise<boolean>;
  pollIntervalMs: number;
}): Promise<IbkrFillWatcher> {
  const {api, emit, getFeeAsset, getQuoteCurrency, isStillWorking, pollIntervalMs} = input;
  const seenExecutions = new Set<string>();
  const reportedOrders = new Set<string>();
  let primed = false;
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;

  /** Executions of an order that is still working, held until IBKR says it is done. */
  const pendingByOrder = new Map<string, Fill[]>();

  const collect = async (trade: IbkrTrade): Promise<void> => {
    if (!IbkrBrokerMapper.isInstrumentTrade(trade)) {
      // Currency conversions share this feed but are nobody's order — see `isInstrumentTrade`.
      return;
    }

    const symbol = trade.symbol;
    if (!symbol) {
      return;
    }

    const pair = new TradingPair(symbol, await getQuoteCurrency(trade.conid));
    const fill = IbkrBrokerMapper.toFill(trade, pair, await getFeeAsset(pair));
    if (!fill) {
      return;
    }

    if (!fill.order_id) {
      /*
       * IBKR omits `order_id` on anything not placed through the API, and the mapper reports that
       * absence as an empty string. Grouping by it would file every manually placed execution on
       * the account under one key and merge them into a single fill with a summed size and a
       * blended price across unrelated instruments. Nothing here placed those orders, so there is
       * no pending order waiting on them either.
       */
      return;
    }

    const existing = pendingByOrder.get(fill.order_id);
    if (existing) {
      existing.push(fill);
    } else {
      pendingByOrder.set(fill.order_id, [fill]);
    }
  };

  const poll = async () => {
    const trades = await api.getTrades();

    for (const trade of trades) {
      const executionKey = toExecutionKey(trade);
      if (seenExecutions.has(executionKey)) {
        continue;
      }

      if (!primed) {
        seenExecutions.add(executionKey);
        continue;
      }

      /*
       * Marked seen only once it has been turned into a fill. Reserving the key up front means a
       * failed currency or fee lookup — swallowed by the caller of a scheduled poll — drops that
       * execution from every later poll, losing the fill even after the gateway recovers.
       */
      await collect(trade);
      seenExecutions.add(executionKey);
    }

    for (const [orderId, fills] of pendingByOrder) {
      if (reportedOrders.has(orderId) || (await isStillWorking(orderId))) {
        continue;
      }

      const merged = mergeFills(fills);
      if (merged) {
        reportedOrders.add(orderId);
        pendingByOrder.delete(orderId);
        emit(merged);
      }
    }

    primed = true;
  };

  /*
   * The baseline is awaited before the watcher is handed back. Leaving it in flight lets an order
   * placed straight afterwards execute while the first response is still on its way: that
   * execution then arrives in the baseline, is filed as history and never reported.
   *
   * It is also the one poll allowed to fail outwards. Swallowing it would leave `primed` false and
   * hand back a watcher whose next successful poll files everything it sees as history — including
   * the executions of orders placed after this call, which are then suppressed for good. A caller
   * can retry a rejection; it cannot notice a watcher that has quietly gone deaf.
   */
  await poll();

  /*
   * Chained rather than `setInterval`: a tick must not start while the previous poll is still
   * awaiting `getTrades`. That call retries indefinitely by default, so overlapping ticks pile up
   * one more retry loop every interval for as long as the gateway is down.
   */
  const scheduleNext = () => {
    if (stopped) {
      return;
    }
    // A failed poll is transient: the next tick tries again rather than killing the watcher.
    timer = setTimeout(
      () =>
        void poll()
          .catch(() => undefined)
          .finally(scheduleNext),
      pollIntervalMs
    );
  };
  scheduleNext();

  return {
    stop: () => {
      stopped = true;
      if (timer) {
        clearTimeout(timer);
      }
    },
  };
}

/** A topic id for one fill subscription. */
export function createFillTopicId(): string {
  return randomUUID();
}
