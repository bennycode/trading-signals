import type {Fill} from '../Broker.js';
import {TradingPair} from '../TradingPair.js';
import type {Trading212API} from './api/Trading212API.js';
import type {HistoryOrder} from './api/schema/HistoryOrderSchema.js';
import {Trading212OrderStatus} from './api/schema/OrderSchema.js';
import {Trading212BrokerMapper} from './Trading212BrokerMapper.js';
import type {Trading212Symbols} from './Trading212Symbols.js';
import {fetchFilledOrdersSince, latestFilledOrderId} from './newFilledOrders.js';

type Listener = {error(error: unknown): void; fill(fill: Fill): void};

type Source = {
  readonly accountCurrency: () => Promise<string>;
  readonly api: Pick<Trading212API, 'getHistoryOrdersPage' | 'getOrders'>;
  readonly intervalMs: number;
  readonly symbols: () => Promise<Trading212Symbols>;
};

type Poll = {listeners: Set<Listener>; ready: Promise<void>; stop(): void};

/** One poll per account, shared by every broker watching it: the history endpoint allows one request a minute. */
const polls = new Map<string, Poll>();

const isFill = (item: HistoryOrder) => item.order.status === Trading212OrderStatus.FILLED && item.fill;

/** Whether the order is over: filled, cancelled, refused or replaced, so there is nothing more to wait for. */
const isDone = (item: HistoryOrder) =>
  item.order.status === Trading212OrderStatus.FILLED ||
  item.order.status === Trading212OrderStatus.CANCELLED ||
  item.order.status === Trading212OrderStatus.REJECTED ||
  item.order.status === Trading212OrderStatus.REPLACED;

/**
 * Starts polling an account's fills, or joins the poll already running for it, and returns the call
 * that leaves it; the last to leave stops it.
 *
 * A new order's fill is found by its id, which is above every one seen. A resting order, a stop say, can
 * fill long after newer orders did, so the poll also follows what is working: an order that is no
 * longer open is looked up in its instrument's history, and reported if it filled.
 */
export async function watchTrading212Fills(key: string, source: Source, listener: Listener): Promise<() => void> {
  let poll = polls.get(key);
  if (!poll) {
    poll = startPoll(source);
    polls.set(key, poll);
    const started = poll;
    started.ready.catch(() => {
      if (polls.get(key) === started) {
        polls.delete(key);
      }
    });
  }
  const joined = poll;
  await joined.ready;
  joined.listeners.add(listener);
  return () => {
    joined.listeners.delete(listener);
    if (joined.listeners.size === 0 && polls.get(key) === joined) {
      polls.delete(key);
      joined.stop();
    }
  };
}

function startPoll({accountCurrency, api, intervalMs, symbols}: Source): Poll {
  const listeners = new Set<Listener>();
  const reported = new Set<number>();
  let lastSeenId = 0;
  let working = new Map<number, string>();
  let timer: NodeJS.Timeout | undefined;
  let stopped = false;

  const workingNow = async () => new Map((await api.getOrders()).map(order => [order.id, order.ticker ?? ''] as const));

  const tick = async () => {
    try {
      // Read before anything moves on, so a failure here leaves every fill to the next poll.
      const [currency, names] = await Promise.all([accountCurrency(), symbols()]);
      const found = await fetchFilledOrdersSince(api, lastSeenId);
      const open = await workingNow();
      for (const [id, ticker] of open) {
        working.set(id, ticker);
      }
      // One look per instrument at most, and none for an order the regular read already found.
      const settled = new Set(found.map(item => item.order.id));
      const gone = [...working].filter(([id]) => !open.has(id) && !settled.has(id));
      for (const ticker of new Set(gone.map(([, ticker]) => ticker))) {
        const {items} = await api.getHistoryOrdersPage({ticker});
        found.push(...items.filter(item => gone.some(([id]) => id === item.order.id) && isFill(item)));
        for (const item of items) {
          if (item.order.id !== undefined && item.order.id !== null && isDone(item)) {
            settled.add(item.order.id);
          }
        }
      }
      // An order gone from the open ones whose outcome its history does not show yet is looked for again.
      for (const id of working.keys()) {
        if (settled.has(id)) {
          working.delete(id);
        }
      }
      for (const item of found) {
        const id = item.order.id ?? 0;
        if (reported.has(id) || stopped) {
          continue;
        }
        // ponytail: every reported id is kept for the poll's life, a few bytes per fill.
        reported.add(id);
        const ticker = item.order.ticker ?? '';
        const pair = new TradingPair(names.symbolOf(ticker), names.currencyOf(ticker) ?? currency);
        const fill = Trading212BrokerMapper.toFilledOrder(item, pair, currency);
        listeners.forEach(each => each.fill(fill));
      }
      lastSeenId = Math.max(lastSeenId, ...found.map(item => item.order.id ?? 0));
    } catch (error) {
      // Heard only while someone listens: a poll stopped mid-request has nobody left to tell.
      listeners.forEach(each => each.error(error));
    } finally {
      if (!stopped) {
        timer = setTimeout(() => void tick(), intervalMs);
      }
    }
  };

  const ready = (async () => {
    const [baseline, open] = await Promise.all([api.getHistoryOrdersPage(), workingNow()]);
    lastSeenId = latestFilledOrderId(baseline.items);
    working = open;
    timer = setTimeout(() => void tick(), intervalMs);
  })();

  return {
    listeners,
    ready,
    stop: () => {
      stopped = true;
      clearTimeout(timer);
    },
  };
}
