import type {Fill} from '../Broker.js';
import {TradingPair} from '../TradingPair.js';
import type {Trading212API} from './api/Trading212API.js';
import type {HistoryOrder} from './api/schema/HistoryOrderSchema.js';
import {Trading212BrokerMapper} from './Trading212BrokerMapper.js';
import type {Trading212Symbols} from './Trading212Symbols.js';
import {fetchFilledOrdersSince, latestFilledOrderId} from './newFilledOrders.js';
import {isFill, isOver, lookUpOutcomes} from './orderOutcomes.js';

export type FillListener = {error(error: unknown): void; fill(fill: Fill): void};

export type FillSource = {
  readonly accountCurrency: () => Promise<string>;
  readonly api: Pick<Trading212API, 'getHistoryOrdersPage' | 'getOrders'>;
  readonly intervalMs: number;
  readonly symbols: () => Promise<Trading212Symbols>;
};

export type FillPoll = {listeners: Set<FillListener>; ready: Promise<void>; stop(): void};

export function startFillPoll({accountCurrency, api, intervalMs, symbols}: FillSource): FillPoll {
  const listeners = new Set<FillListener>();
  const reported = new Set<number>();
  let lastSeenId = 0;
  let working = new Map<number, string>();
  let timer: NodeJS.Timeout | undefined;
  let stopped = false;

  const workingNow = async () => new Map((await api.getOrders()).map(order => [order.id, order.ticker ?? ''] as const));

  /** Hands each fill on once, under the name its strategy knows the instrument by. */
  const report = (items: readonly HistoryOrder[], currency: string, names: Trading212Symbols) => {
    for (const item of items) {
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
  };

  const tick = async () => {
    try {
      // Read before anything moves on, so a failure here leaves every fill to the next poll.
      const [currency, names] = await Promise.all([accountCurrency(), symbols()]);
      const fresh = await fetchFilledOrdersSince(api, lastSeenId);
      // Handed on first, so looking up older orders below never holds a new fill back.
      report(fresh, currency, names);
      // Only from the regular read: a lookup by instrument can skip an order filled on another one meanwhile.
      lastSeenId = Math.max(lastSeenId, ...fresh.map(item => item.order.id ?? 0));
      const open = await workingNow();
      for (const [id, ticker] of open) {
        working.set(id, ticker);
      }
      const done = new Set(fresh.filter(isOver).map(item => item.order.id));
      const gone = [...working].filter(([id]) => !open.has(id) && !done.has(id));
      for (const ticker of new Set(gone.map(([, ticker]) => ticker))) {
        const outcomes = await lookUpOutcomes(
          api,
          ticker,
          new Set(gone.filter(([, of]) => of === ticker).map(([id]) => id))
        );
        report(outcomes.filter(isFill), currency, names);
        outcomes.filter(isOver).forEach(item => done.add(item.order.id));
      }
      // An order gone from the open ones whose outcome its history does not show yet is looked for again.
      for (const id of working.keys()) {
        if (done.has(id)) {
          working.delete(id);
        }
      }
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
