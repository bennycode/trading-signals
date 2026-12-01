import Big from 'big.js';
import {ATR} from 'trading-signals';

/**
 * Cross-sectional momentum over a whole universe, which no {@link Strategy} can express: a strategy
 * is handed one instrument's candles and cannot see the others, while this has to rank every name
 * against every other before it can decide what to hold.
 *
 * The signal is the 12-1 window of Jegadeesh & Titman (1993), the same one
 * {@link SP500MomentumReport} publishes: twelve months of return ending a month before the decision,
 * dropping the most recent month to sidestep short-term reversal.
 */

/** Just enough of a daily bar to rank and to run a stop against. */
export interface MomentumBar {
  close: number;
  day: string;
  high: number;
  low: number;
  open: number;
}

/** How a position is protected, if at all. A floor never moves; see {@link ExitRule}. */
export type ExitRule =
  | {kind: 'none'}
  /**
   * A floor a multiple of the entry's average range below the entry, fixed for the life of the
   * position. Deliberately not a trail: a trail ratchets up and eventually sells every position it
   * protects, which costs more than the drawdown it saves.
   */
  | {atrMultiple: number; kind: 'atrFloor'};

export interface MomentumConfig {
  /** Trading days in the formation window, after the skip. */
  formationDays: number;
  exit: ExitRule;
  /**
   * Smallest average range, as a percent of price, a name may have to be eligible. A name pinned
   * near a takeover price ranks highly on a year of return while having no move left in it, and a
   * floor set from its collapsed range sits close enough to trigger on noise.
   */
  minAtrPercent: number;
  /** Charged per side, so a round trip costs twice this. */
  costPerSide: number;
  /** Trading days dropped between the formation window and the decision. */
  skipDays: number;
  topN: number;
}

export const DEFAULT_MOMENTUM_CONFIG: MomentumConfig = {
  costPerSide: 0.0005,
  exit: {atrMultiple: 2, kind: 'atrFloor'},
  /** Twelve months of trading days. */
  formationDays: 252,
  minAtrPercent: 0.5,
  /** One month, the "1" of 12-1. */
  skipDays: 21,
  topN: 20,
};

export interface MomentumResult {
  /** Worst peak-to-trough fall of the equity curve. */
  drawdown: number;
  /** Equity per day, starting from one unit of cash. */
  curve: number[];
  rebalances: number;
  /** Share of opened positions that hit their floor. */
  stoppedPct: number;
  /** Terminal wealth from one unit of cash. */
  wealth: number;
}

/** Average true range per day, so a rank and a floor read the same number the live code would. */
export function atrByDay(bars: MomentumBar[], period = 14): Map<string, number> {
  const readings = new Map<string, number>();
  const atr = new ATR(period);
  for (const bar of bars) {
    atr.add({close: bar.close, high: bar.high, low: bar.low});
    const reading = atr.getResult();
    if (reading !== undefined) {
      readings.set(bar.day, Number(reading));
    }
  }
  return readings;
}

export interface Universe {
  /** Trading calendar, oldest first. Every lookup is positional against this. */
  days: string[];
  series: Map<string, {atr: Map<string, number>; bars: Map<string, MomentumBar>}>;
}

/** Builds the positional view the simulation needs from raw bars. */
export function toUniverse(bySymbol: Map<string, MomentumBar[]>, days: string[]): Universe {
  const series = new Map<string, {atr: Map<string, number>; bars: Map<string, MomentumBar>}>();
  for (const [symbol, bars] of bySymbol) {
    series.set(symbol, {atr: atrByDay(bars), bars: new Map(bars.map(bar => [bar.day, bar]))});
  }
  return {days, series};
}

/**
 * The bar at or shortly after a calendar position, so a holiday or a missing print resolves forward
 * instead of dropping the name from the ranking.
 */
function barAtOrAfter(
  series: {bars: Map<string, MomentumBar>},
  days: string[],
  fromIndex: number
): MomentumBar | undefined {
  for (let index = Math.max(0, fromIndex); index < Math.min(fromIndex + 6, days.length); index++) {
    const day = days[index];
    const bar = day === undefined ? undefined : series.bars.get(day);
    if (bar) {
      return bar;
    }
  }
  return undefined;
}

export interface Ranked {
  atr: number;
  returnPct: number;
  symbol: string;
}

/**
 * Ranks the universe by its formation-window return at a calendar position, best first. Names
 * without a usable price pair, without an average range, or below {@link MomentumConfig.minAtrPercent}
 * are left out rather than ranked on partial data.
 */
export function rankByMomentum(universe: Universe, atIndex: number, config: MomentumConfig): Ranked[] {
  const recentIndex = atIndex - config.skipDays;
  const pastIndex = recentIndex - config.formationDays;
  if (pastIndex < 0) {
    return [];
  }

  const ranked: Ranked[] = [];
  for (const [symbol, series] of universe.series) {
    const decisionDay = universe.days[atIndex];
    const recent = barAtOrAfter(series, universe.days, recentIndex);
    const past = barAtOrAfter(series, universe.days, pastIndex);
    const atr = decisionDay === undefined ? undefined : series.atr.get(decisionDay);

    if (recent === undefined || past === undefined || past.close <= 0 || atr === undefined) {
      continue;
    }
    if ((atr / recent.close) * 100 < config.minAtrPercent) {
      continue;
    }
    ranked.push({atr, returnPct: ((recent.close - past.close) / past.close) * 100, symbol});
  }

  ranked.sort((a, b) => b.returnPct - a.returnPct);
  return ranked;
}

/** First calendar position of each month, which is when the ranking is published and acted on. */
export function monthlyRebalanceIndices(days: string[], fromIndex: number): number[] {
  const indices: number[] = [];
  let seen = '';
  for (const [index, day] of days.entries()) {
    const month = day.slice(0, 7);
    if (month !== seen) {
      seen = month;
      if (index >= fromIndex) {
        indices.push(index);
      }
    }
  }
  return indices;
}

export function maxDrawdown(curve: number[]): number {
  let peak = 0;
  let worst = 0;
  for (const value of curve) {
    peak = Math.max(peak, value);
    if (peak > 0) {
      worst = Math.min(worst, value / peak - 1);
    }
  }
  return worst;
}

/** One holding between two rebalances, carrying its own floor. */
interface Lot {
  cash: number;
  floor: number;
  /** Last price seen, so a name whose prints stop is held at its last value rather than at zero. */
  lastPrice: number;
  shares: number;
  symbol: string;
}

/**
 * Runs the portfolio: each month, hold the top `topN` equally weighted until the next month, selling
 * a name early only if its floor is reached.
 *
 * A stopped name stays in cash until the next rebalance, which is when the signal next speaks. The
 * equity curve is daily, so the drawdown is the one a holder actually felt rather than a month-end
 * sample that hides the inside of a fall.
 */
export function simulateMomentumPortfolio(
  universe: Universe,
  config: MomentumConfig,
  /** First calendar position the portfolio may trade from, so a window can start after the warm-up. */
  fromIndex = 0
): MomentumResult {
  const warmUp = config.formationDays + config.skipDays;
  const rebalances = monthlyRebalanceIndices(universe.days, Math.max(warmUp, fromIndex));
  const curve: number[] = [];
  let equity = 1;
  let opened = 0;
  let stopped = 0;

  for (const [slot, startIndex] of rebalances.entries()) {
    const endIndex = rebalances[slot + 1] ?? universe.days.length - 1;
    const picks = rankByMomentum(universe, startIndex, config).slice(0, config.topN);
    if (picks.length === 0) {
      continue;
    }

    const perName = equity / picks.length;
    const lots: Lot[] = picks.map(pick => {
      const series = universe.series.get(pick.symbol);
      const startDay = universe.days[startIndex];
      const bar = series && startDay !== undefined ? series.bars.get(startDay) : undefined;
      if (!series || !bar) {
        /* No print on the decision day leaves the slot in cash rather than guessing an entry. */
        return {cash: perName, floor: 0, lastPrice: 0, shares: 0, symbol: pick.symbol};
      }
      opened++;
      return {
        cash: 0,
        floor: config.exit.kind === 'atrFloor' ? bar.close - config.exit.atrMultiple * pick.atr : -Infinity,
        lastPrice: bar.close,
        shares: (perName / bar.close) * (1 - config.costPerSide),
        symbol: pick.symbol,
      };
    });

    for (let index = startIndex; index <= endIndex; index++) {
      const day = universe.days[index];
      if (day === undefined) {
        continue;
      }
      let value = 0;
      for (const lot of lots) {
        const bar = universe.series.get(lot.symbol)?.bars.get(day);
        if (bar) {
          lot.lastPrice = bar.close;
        }
        if (lot.shares > 0 && bar && bar.low <= lot.floor) {
          /* A gap through the floor fills at the open, not at the floor it jumped over. */
          lot.cash = lot.shares * Math.min(lot.floor, bar.open) * (1 - config.costPerSide);
          lot.shares = 0;
          stopped++;
        }
        value += lot.shares > 0 ? lot.shares * (bar?.close ?? lot.lastPrice) : lot.cash;
      }
      if (value > 0) {
        curve.push(value);
      }
    }

    const endDay = universe.days[endIndex];
    equity = lots.reduce((sum, lot) => {
      const bar = endDay === undefined ? undefined : universe.series.get(lot.symbol)?.bars.get(endDay);
      return sum + (lot.shares > 0 ? lot.shares * (bar?.close ?? lot.lastPrice) * (1 - config.costPerSide) : lot.cash);
    }, 0);
  }

  return {
    curve,
    drawdown: maxDrawdown(curve),
    rebalances: rebalances.length,
    stoppedPct: opened === 0 ? 0 : (stopped / opened) * 100,
    wealth: equity,
  };
}

/** Buy and hold one instrument over the same window, which is what the portfolio has to beat. */
export function simulateBuyAndHold(bars: MomentumBar[], days: string[], fromIndex: number, costPerSide: number) {
  const byDay = new Map(bars.map(bar => [bar.day, bar]));
  const window = days.slice(fromIndex);
  const first = window.map(day => byDay.get(day)).find(bar => bar !== undefined);
  const closes = window.map(day => byDay.get(day)?.close).filter((close): close is number => close !== undefined);
  const last = closes.at(-1);

  if (!first || last === undefined) {
    return {curve: [], drawdown: Number.NaN, wealth: Number.NaN};
  }
  const shares = (1 / first.close) * (1 - costPerSide);
  return {
    curve: closes.map(close => shares * close),
    drawdown: maxDrawdown(closes),
    wealth: new Big(shares)
      .times(last)
      .times(1 - costPerSide)
      .toNumber(),
  };
}
