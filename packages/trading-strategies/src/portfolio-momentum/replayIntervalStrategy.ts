import {OrderSide, type Bar} from '@typedtrader/exchange';
import type {Strategy} from '../strategy/Strategy.js';
import type {TriggerBroker, TriggerVenue} from '../strategy/StrategyTrigger.js';
import {maxDrawdown, type MomentumBar} from './momentumPortfolio.js';

/**
 * Drives an interval strategy through history: the same `onTrigger` the bot runs, woken once per
 * trading day with a venue that answers from bars up to that day and a broker that fills its market
 * orders at the next open.
 *
 * This measures the code that trades, which `simulateMomentumPortfolio` does not: that carries its
 * own copy of the decision and has drifted from it. The two are worth reading side by side, because
 * the gap between them is what the live path gives up.
 */

/** A fill is the next session's open, so a decision never trades on a price it was made from. */
interface Order {
  side: OrderSide;
  size: number;
  symbol: string;
}

export interface ReplayResult {
  /** Account value per trading day, starting from `startCash`. */
  curve: number[];
  drawdown: number;
  /** Everything the strategy said, so a refusal or a deferral is visible rather than inferred. */
  messages: string[];
  /** Orders that filled, which is fewer than those placed when a name had no print to fill at. */
  fills: number;
  /** Holdings sold by a protective floor rather than by a rebalance. */
  stopped: number;
  wealth: number;
}

export interface ReplayOptions {
  bySymbol: Map<string, MomentumBar[]>;
  /** Charged per side against the fill price, standing in for the spread a market order pays. */
  costPerSide?: number;
  days: readonly string[];
  /** First calendar position the strategy may be woken on, so the formation window can warm up. */
  fromIndex: number;
  startCash?: number;
  strategy: Strategy;
}

/**
 * Answers a bars request out of a history already in memory, honouring the window the caller asked
 * for. Serving everything regardless of `end` would let a decision read the bars it is about to
 * trade on, which is the one thing a replay must not allow.
 */
export function barsFromHistory(bySymbol: Map<string, MomentumBar[]>): TriggerVenue['getStockBars'] {
  return async params => {
    const bars: Record<string, Bar[]> = {};
    for (const symbol of params.symbols.split(',')) {
      const series = bySymbol.get(symbol);
      if (!series) {
        continue;
      }
      bars[symbol] = series
        .filter(bar => bar.day <= params.end.slice(0, 10) && bar.day >= params.start.slice(0, 10))
        .map(bar => ({
          c: bar.close,
          h: bar.high,
          l: bar.low,
          n: 0,
          o: bar.open,
          t: `${bar.day}T00:00:00Z`,
          v: 0,
          vw: bar.close,
        }));
    }
    return {bars, next_page_token: null};
  };
}

export async function replayIntervalStrategy(options: ReplayOptions): Promise<ReplayResult> {
  const {bySymbol, costPerSide = 0.0005, days, fromIndex, startCash = 100_000, strategy} = options;

  const barsBySymbolAndDay = new Map(
    [...bySymbol].map(([symbol, bars]) => [symbol, new Map(bars.map(bar => [bar.day, bar]))] as const)
  );
  /** Share count per symbol. A name is dropped once sold out, as a venue drops a closed position. */
  const positions = new Map<string, number>();
  /** Placed on one day, filled on the next, which is what a market order sent after the close does. */
  let working: Order[] = [];
  /** Protective stops resting under a holding, by symbol, until the day's low reaches one. */
  const stops = new Map<string, number>();
  let stopped = 0;
  let cash = startCash;
  let fills = 0;
  const curve: number[] = [];
  const messages: string[] = [];

  const barOn = (symbol: string, day: string) => barsBySymbolAndDay.get(symbol)?.get(day);
  /** Last close at or before a position, so a name whose prints stop is held at its last value. */
  const priceOn = (symbol: string, upToIndex: number) => {
    for (let index = upToIndex; index >= 0 && index > upToIndex - 10; index--) {
      const day = days[index];
      const bar = day === undefined ? undefined : barOn(symbol, day);
      if (bar) {
        return bar.close;
      }
    }
    return undefined;
  };
  const equityOn = (dayIndex: number) => {
    let value = cash;
    for (const [symbol, size] of positions) {
      value += size * (priceOn(symbol, dayIndex) ?? 0);
    }
    return value;
  };

  strategy.onMessage = text => messages.push(text);

  for (let dayIndex = fromIndex; dayIndex < days.length; dayIndex++) {
    const day = days[dayIndex];
    if (day === undefined) {
      continue;
    }

    /* Yesterday's orders fill at today's open, before the strategy gets to look at today. */
    for (const order of working) {
      const bar = barOn(order.symbol, day);
      if (!bar) {
        continue;
      }
      const held = positions.get(order.symbol) ?? 0;
      if (order.side === OrderSide.SELL) {
        const size = Math.min(order.size, held);
        if (size <= 0) {
          continue;
        }
        cash += size * bar.open * (1 - costPerSide);
        if (held - size <= 0) {
          positions.delete(order.symbol);
        } else {
          positions.set(order.symbol, held - size);
        }
      } else {
        cash -= order.size * bar.open * (1 + costPerSide);
        positions.set(order.symbol, held + order.size);
      }
      fills++;
    }
    working = [];

    /*
     * A resting stop is checked against the day it rests through, and a market that gaps past it
     * fills at the open rather than at the price it jumped over.
     */
    for (const [symbol, stopPrice] of stops) {
      const bar = barOn(symbol, day);
      const held = positions.get(symbol) ?? 0;
      if (!bar || held <= 0) {
        continue;
      }
      if (bar.low <= stopPrice) {
        cash += held * Math.min(stopPrice, bar.open) * (1 - costPerSide);
        positions.delete(symbol);
        stops.delete(symbol);
        stopped++;
        fills++;
      }
    }

    const placed: Order[] = [];
    const broker: TriggerBroker = {
      /* What frees the shares a sell needs, which is the reason the live path cancels first. */
      cancelOpenOrders: async pair => {
        stops.delete(pair.base);
        return [];
      },
      placeMarketOrder: async (pair, orderOptions) => {
        placed.push({side: orderOptions.side, size: Number(orderOptions.size), symbol: pair.base});
        return undefined;
      },
      placeStopOrder: async (pair, stopOptions) => {
        stops.set(pair.base, Number(stopOptions.stopPrice));
        return undefined;
      },
    };

    const api: TriggerVenue = {
      getAccount: async () => ({cash: String(cash), equity: String(equityOn(dayIndex))}),
      getOrders: async () => [
        ...working.map(order => ({symbol: order.symbol, type: 'market'})),
        ...[...stops.keys()].map(symbol => ({symbol, type: 'stop'})),
      ],
      getPositions: async () =>
        [...positions].map(([symbol, size]) => ({
          avg_entry_price: String(priceOn(symbol, dayIndex) ?? 0),
          current_price: String(priceOn(symbol, dayIndex) ?? 0),
          qty: String(size),
          symbol,
        })),
      getStockBars: barsFromHistory(bySymbol),
    };

    /*
     * Not woken on the final day: its orders would have no session to fill in, and an unfilled plan
     * left in the result would read as a rebalance that silently did not happen.
     */
    if (dayIndex < days.length - 1) {
      /* Noon UTC: inside the simulated day, so the day's own bar is the newest one it can read. */
      const atMillis = Date.parse(`${day}T12:00:00Z`);
      await strategy.onTrigger({api, broker, now: () => atMillis});
      working = placed;
    }

    curve.push(equityOn(dayIndex));
  }

  strategy.onMessage = undefined;
  const lastIndex = days.length - 1;
  return {curve, drawdown: maxDrawdown(curve), fills, messages, stopped, wealth: equityOn(lastIndex)};
}
