import Big from 'big.js';
import {ATR} from 'trading-signals';
import {OrderType, TradingPair} from '@typedtrader/exchange';
import type {AccountSnapshot} from '../account/AccountLedger.js';
import type {Candle, PendingOrder} from '@typedtrader/exchange';

/**
 * Cross-sectional momentum over a whole universe: every name is ranked against every other by its
 * 12-1 return, the window of Jegadeesh & Titman (1993), twelve months of return ending a month before
 * the decision, which drops the most recent month to sidestep short-term reversal.
 */

/** Just enough of a daily bar to rank on and to measure an average range from. */
export type MomentumBar = {
  readonly close: number;
  readonly day: string;
  readonly high: number;
  readonly low: number;
};

export type MomentumConfig = {
  /** How many average ranges below the price a holding's protective floor rests, or `0` for none. */
  readonly atrMultiple: number;
  /** Trading days in the formation window, after the skip. */
  readonly formationDays: number;
  /**
   * Smallest average range, as a percent of price, a name may have to be eligible. A name pinned near
   * a takeover price ranks highly on a year of return while having no move left in it, and a floor set
   * from its collapsed range sits close enough to trigger on noise.
   */
  readonly minAtrPercent: number;
  /** Trading days dropped between the formation window and the decision: the "1" of 12-1. */
  readonly skipDays: number;
  readonly topN: number;
};

/** Daily bars beyond the formation window, so the average range has settled before the newest one. */
export const ATR_WARM_UP_DAYS = 80;

export type Ranked = {readonly atr: number; readonly returnPct: number; readonly symbol: string};

function atrOn(bars: readonly MomentumBar[], day: string, period = 14): number | undefined {
  const atr = new ATR(period);
  let reading: number | undefined;
  for (const bar of bars) {
    atr.add({close: bar.close, high: bar.high, low: bar.low});
    if (bar.day === day) {
      const result = atr.getResult();
      reading = result === undefined ? undefined : Number(result);
    }
  }
  return reading;
}

/**
 * The bar at or shortly after a calendar position, so a holiday or a missing print resolves forward
 * instead of dropping the name from the ranking.
 */
function barAtOrAfter(
  bars: ReadonlyMap<string, MomentumBar>,
  days: readonly string[],
  fromIndex: number
): MomentumBar | undefined {
  for (let index = Math.max(0, fromIndex); index < Math.min(fromIndex + 6, days.length); index++) {
    const day = days[index];
    const bar = day === undefined ? undefined : bars.get(day);
    if (bar) {
      return bar;
    }
  }
  return undefined;
}

/**
 * The strongest names by formation-window return on the newest day, best first, at most `topN`. Names
 * without a usable price on both ends of the window, without an average range, or below
 * {@link MomentumConfig.minAtrPercent} are left out rather than ranked on partial data.
 */
export function rankLatest(bySymbol: ReadonlyMap<string, readonly MomentumBar[]>, config: MomentumConfig): Ranked[] {
  // Every trading day seen across the universe, since no single name is guaranteed a print every session.
  const days = [...new Set([...bySymbol.values()].flatMap(bars => bars.map(bar => bar.day)))].sort();
  const atIndex = days.length - 1;
  const decisionDay = days[atIndex];
  const recentIndex = atIndex - config.skipDays;
  const pastIndex = recentIndex - config.formationDays;
  if (pastIndex < 0 || decisionDay === undefined) {
    return [];
  }

  const ranked: Ranked[] = [];
  for (const [symbol, bars] of bySymbol) {
    const byDay = new Map(bars.map(bar => [bar.day, bar]));
    const recent = barAtOrAfter(byDay, days, recentIndex);
    const past = barAtOrAfter(byDay, days, pastIndex);
    const atr = atrOn(bars, decisionDay);
    if (recent === undefined || past === undefined || past.close <= 0 || atr === undefined) {
      continue;
    }
    // Measured against the price on the decision day, which is what the floor is set from.
    const latest = bars.at(-1)?.close ?? recent.close;
    if ((atr / latest) * 100 < config.minAtrPercent) {
      continue;
    }
    ranked.push({atr, returnPct: ((recent.close - past.close) / past.close) * 100, symbol});
  }
  return ranked.sort((a, b) => b.returnPct - a.returnPct).slice(0, config.topN);
}

export type Holding = {readonly price: Big; readonly size: Big; readonly symbol: string};

export type RebalanceOrder =
  | {readonly kind: 'sell'; readonly reason: 'left the ranking'; readonly symbol: string}
  | {readonly kind: 'sell'; readonly reason: 'trim to target'; readonly size: Big; readonly symbol: string}
  | {
      readonly kind: 'buy';
      readonly reason: 'entered the ranking' | 'top up to target';
      readonly spend: Big;
      readonly symbol: string;
    };

export type RebalancePlan =
  | {readonly refusal: string}
  | {
      /** The floor each target name should rest under once its buy has filled. */
      readonly floors: ReadonlyMap<string, Big>;
      readonly orders: readonly RebalanceOrder[];
      readonly perName: Big;
    };

/**
 * Smallest fraction of a target weight worth trading. A rebalance that moves a position by a fraction
 * of a percent pays a spread for nothing, and at twenty names those crumbs add up to a handful of
 * pointless orders every month.
 */
export const MIN_TRADE_FRACTION = 0.05;

/**
 * The orders that bring the holdings to an equal weight in each target name, sells first, and the
 * floor each target name should rest under.
 *
 * Refuses rather than guesses when the ranking is too short to fill the portfolio: a month where the
 * data arrived incomplete would otherwise concentrate the whole account into whatever few names did
 * rank, which is the opposite of what the sizing is for.
 */
export function planRebalance(input: {
  config: MomentumConfig;
  /** What the portfolio is worth: its free cash and its holdings at their latest close. */
  equity: Big;
  holdings: readonly Holding[];
  prices: ReadonlyMap<string, Big>;
  target: readonly Ranked[];
}): RebalancePlan {
  const {config, equity, holdings, prices, target} = input;
  if (target.length < config.topN) {
    return {
      refusal: `Only ${target.length} of ${config.topN} names ranked, so the account would be concentrated into too few. Check the price data before trading.`,
    };
  }
  if (equity.lte(0)) {
    return {refusal: `The portfolio is worth ${equity.toFixed()}, so there is nothing to allocate.`};
  }

  const wanted = new Set(target.map(entry => entry.symbol));
  const held = new Map(holdings.map(holding => [holding.symbol, holding]));
  const perName = equity.div(target.length);
  const sells: RebalanceOrder[] = holdings
    .filter(holding => !wanted.has(holding.symbol))
    .map(holding => ({kind: 'sell', reason: 'left the ranking', symbol: holding.symbol}));
  const buys: RebalanceOrder[] = [];
  const floors = new Map<string, Big>();

  for (const entry of target) {
    const price = prices.get(entry.symbol);
    if (price === undefined || price.lte(0)) {
      continue;
    }
    const floor = price.minus(new Big(entry.atr).times(config.atrMultiple));
    if (config.atrMultiple > 0 && floor.gt(0)) {
      floors.set(entry.symbol, floor);
    }
    const holding = held.get(entry.symbol);
    const current = holding ? holding.size.times(price) : new Big(0);
    const delta = perName.minus(current);
    // Below the threshold the drift is left alone rather than paying a spread to shave it.
    if (delta.abs().lt(perName.times(MIN_TRADE_FRACTION))) {
      continue;
    }
    if (delta.gt(0)) {
      buys.push({
        kind: 'buy',
        reason: holding ? 'top up to target' : 'entered the ranking',
        spend: delta,
        symbol: entry.symbol,
      });
    } else {
      sells.push({kind: 'sell', reason: 'trim to target', size: delta.abs().div(price), symbol: entry.symbol});
    }
  }

  return {floors, orders: [...sells, ...buys], perName};
}

/** How far above the latest price an entry's limit sits, so a small move does not leave it standing. */
const LIMIT_SLACK = new Big(0.01);
/** A minute older than this is no price to set a limit from: the market it came from has moved on or closed. */
const FRESH_PRICE_IN_MS = 15 * 60_000;
/** A share count this close above a whole number may be rounded down to it when placed. */
const WHOLE_SHARE_MARGIN = new Big(0.001);

/** Buys scaled down together to the cash there is, so none is cut short by the order of placing. */
export function withinCash<T extends {readonly order: RebalanceOrder}>(ready: readonly T[], cash: Big): T[] {
  const spend = ready.reduce((sum, {order}) => (order.kind === 'buy' ? sum.plus(order.spend) : sum), new Big(0));
  if (spend.lte(cash) || spend.eq(0)) {
    return [...ready];
  }
  const share = cash.div(spend);
  return ready.map(entry =>
    entry.order.kind === 'buy' ? {...entry, order: {...entry.order, spend: entry.order.spend.times(share)}} : entry
  );
}

/** An instrument's working orders other than its floor, the stop that protects a holding. */
export function besidesFloor(orders: readonly PendingOrder[] = []): PendingOrder[] {
  return orders.filter(order => order.type !== OrderType.STOP);
}

/**
 * The unfilled entries to buy again, each with the cash it was planned with, and the cash their
 * resting limits hold back from what the account reports free.
 *
 * An entry is bought again once nothing works on it any more, or, while `swapping` in the regular
 * session, when only its limit does, which the router then replaces with a market buy. Never the
 * market buy that replaced it, and never before its orders were read. Swaps go first: each frees its
 * own limit's cash before it buys, so a buy routed after them finds that cash free.
 */
export function entriesToRetry(
  unfilled: readonly (readonly [symbol: string, spend: string])[],
  snapshot: AccountSnapshot,
  swapping: boolean
): {freed: Big; retried: {order: RebalanceOrder; pair: TradingPair}[]} {
  const working = (pair: TradingPair) => besidesFloor(snapshot.openOrders.get(pair.asString('/')));
  const retried = unfilled
    .map(([symbol, spend]) => ({
      order: {kind: 'buy', reason: 'entered the ranking', spend: new Big(spend), symbol} as const,
      pair: new TradingPair(symbol, 'USD'),
    }))
    .filter(
      ({pair}) =>
        !snapshot.unread.has(pair.asString('/')) &&
        // One limit is the entry's own; a second is not the router's to replace, and could fill too.
        working(pair).length <= 1 &&
        working(pair).every(order => swapping && order.type === OrderType.LIMIT)
    )
    .sort((a, b) => working(b.pair).length - working(a.pair).length);
  const freed = retried
    .flatMap(({pair}) => working(pair))
    .reduce(
      (sum, order) => (order.type === OrderType.LIMIT ? sum.plus(new Big(order.size).times(order.price)) : sum),
      new Big(0)
    );
  return {freed, retried};
}

const NEW_YORK_CLOCK = new Intl.DateTimeFormat('en-US', {
  hour: 'numeric',
  hourCycle: 'h23',
  minute: 'numeric',
  timeZone: 'America/New_York',
  weekday: 'short',
});

/**
 * Whether US stocks are in their regular session, 09:30 to 16:00 New York time on a weekday, where a
 * market order fills at once and a limit only risks being left behind.
 *
 * ponytail: no holiday or half-day calendar. On those a market order rests until the next open,
 * which is what it did before limits existed; the broker's clock is the upgrade if that matters.
 */
export function inRegularSession(now: number): boolean {
  const parts = Object.fromEntries(NEW_YORK_CLOCK.formatToParts(now).map(({type, value}) => [type, value]));
  const minutes = Number(parts.hour) * 60 + Number(parts.minute);
  return parts.weekday !== 'Sat' && parts.weekday !== 'Sun' && minutes >= 9 * 60 + 30 && minutes < 16 * 60;
}

/**
 * The limit to enter a name at from its latest minute, or none to enter at market. Alpaca sends whole
 * shares good till cancelled and inside regular hours only, so a limit left unfilled there would rest
 * for good: an entry that would buy whole shares, rare as it is, gets no limit either.
 */
export function entryLimit(latest: Candle | undefined, spend: Big, now: number): Big | undefined {
  if (!latest || now - latest.openTimeInMillis > FRESH_PRICE_IN_MS) {
    return undefined;
  }
  const limit = new Big(latest.close).times(LIMIT_SLACK.plus(1));
  return spend.div(limit).mod(1).gte(WHOLE_SHARE_MARGIN) ? limit : undefined;
}
