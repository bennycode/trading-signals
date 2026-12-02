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
  | {
      atrMultiple: number;
      kind: 'atrFloor';
      /**
       * Whether a surviving holding's floor is recomputed from the current price at each rebalance.
       * Doing so is a coarse trail — it steps up as the position runs, but on the rebalance calendar
       * rather than on every tick, so it does not sell a winner on ordinary noise the way a daily
       * ratchet does.
       */
      reArm: boolean;
    };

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
  /** How often the portfolio is brought back to the ranking. */
  cadence: Cadence;
  /**
   * `'equal'` trims every holding back to an equal share at each rebalance, which takes money off
   * the names that ran and is what locks a gain in without a trailing stop. `'drift'` leaves
   * survivors alone, so winners compound into large positions and carry the drawdown with them.
   *
   * Only the delta is ever traded either way: trimming does not mean selling and re-buying.
   */
  weighting: 'drift' | 'equal';
  /** Trading days dropped between the formation window and the decision. */
  skipDays: number;
  /**
   * Ranks skipped before the first holding, so `5` holds ranks 6 to 6+topN. A real gradient still
   * pays below the very top; a result that comes from one or two moonshots collapses without them.
   */
  skipRanks: number;
  topN: number;
}

/**
 * The settings measured as the best trade of return against the depth of the fall: over 488 S&P 500
 * names from 2022-03 to 2026-11 they returned 99.3% against the index's 69.4% while drawing down
 * 23.0% against its 22.8% — more return at the index's own risk.
 *
 * A faster cadence returns more and hurts more (daily with a fixed floor made 147.4% and fell
 * 33.6%), and re-arming only pays on this monthly calendar: re-armed weekly or daily it is an
 * ordinary trail again, and gives back most of the return for a worse fall.
 *
 * Those figures are this simulation's. `replayIntervalStrategy` measures the same choice on the code
 * that trades, over 2022-03 to 2026-12: without a floor it made 170.1% and fell 37.8%, with a 2x
 * floor 93.7% and fell 24.0%, against the index's 71.6% and 22.8%. The two agree once they model the
 * same strategy, so the floor is what buys the index's own risk, and it costs three quarters of the
 * return above it to do so.
 */
export const DEFAULT_MOMENTUM_CONFIG: MomentumConfig = {
  cadence: 'monthly',
  costPerSide: 0.0005,
  exit: {atrMultiple: 2, kind: 'atrFloor', reArm: true},
  /** Twelve months of trading days. */
  formationDays: 252,
  minAtrPercent: 0.5,
  /** One month, the "1" of 12-1. */
  skipDays: 21,
  skipRanks: 0,
  topN: 20,
  weighting: 'equal',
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

/** How often the ranking is re-read and the portfolio brought back to it. */
export type Cadence = 'daily' | 'monthly' | 'weekly';

/**
 * The calendar positions a rebalance happens on.
 *
 * Monthly is when {@link SP500MomentumReport} publishes, and the 12-1 signal moves on that scale:
 * its formation window is a year long, so a day's worth of new data barely moves a rank. Re-reading
 * it more often mostly trades the churn at the edge of the top N.
 */
export function rebalanceIndices(days: string[], fromIndex: number, cadence: Cadence = 'monthly'): number[] {
  const indices: number[] = [];
  let seen = '';
  for (const [index, day] of days.entries()) {
    if (cadence === 'daily') {
      if (index >= fromIndex) {
        indices.push(index);
      }
      continue;
    }
    /* A week is keyed by its Monday, so a holiday-shortened week still rebalances once. */
    const key =
      cadence === 'monthly'
        ? day.slice(0, 7)
        : (() => {
            const date = new Date(`${day}T00:00:00Z`);
            date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
            return date.toISOString().slice(0, 10);
          })();
    if (key !== seen) {
      seen = key;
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
  const rebalances = new Set(rebalanceIndices(universe.days, Math.max(warmUp, fromIndex), config.cadence));
  if (rebalances.size === 0) {
    /* A calendar too short for the formation window has no decision to make, which is not a loss. */
    return {curve: [], drawdown: 0, rebalances: 0, stoppedPct: 0, wealth: 1};
  }
  const firstIndex = Math.min(...rebalances);
  const curve: number[] = [];
  /** Open positions by symbol, which survive a rebalance that did not touch them. */
  const held = new Map<string, Lot>();
  let cash = 1;
  let opened = 0;
  let stopped = 0;

  const valueOf = (lot: Lot, day: string) =>
    lot.shares * (universe.series.get(lot.symbol)?.bars.get(day)?.close ?? lot.lastPrice);

  for (let index = firstIndex; index < universe.days.length; index++) {
    const day = universe.days[index];
    if (day === undefined) {
      continue;
    }

    /*
     * Only the difference is traded. Selling and re-buying every holding each period would charge a
     * full round trip on positions whose membership never changed, which at a daily cadence costs
     * more than the strategy earns and measures the cost model rather than the signal.
     */
    if (rebalances.has(index)) {
      const target = rankByMomentum(universe, index, config).slice(config.skipRanks, config.skipRanks + config.topN);
      const wanted = new Set(target.map(entry => entry.symbol));

      for (const [symbol, lot] of held) {
        if (!wanted.has(symbol)) {
          cash += valueOf(lot, day) * (1 - config.costPerSide);
          held.delete(symbol);
        }
      }

      const tradeable = target.filter(entry => universe.series.get(entry.symbol)?.bars.get(day) !== undefined);

      if (config.weighting === 'equal') {
        const equity = cash + [...held.values()].reduce((sum, lot) => sum + valueOf(lot, day), 0);
        const perName = tradeable.length === 0 ? 0 : equity / tradeable.length;

        for (const entry of tradeable) {
          const bar = universe.series.get(entry.symbol)?.bars.get(day);
          if (!bar || perName <= 0) {
            continue;
          }
          const lot = held.get(entry.symbol);
          const current = lot ? valueOf(lot, day) : 0;
          /* Only the gap to the target weight changes hands, so the cost scales with drift. */
          const delta = perName - current;
          cash -= delta;
          const shares = lot
            ? lot.shares + (delta / bar.close) * (1 - config.costPerSide)
            : (perName / bar.close) * (1 - config.costPerSide);
          if (!lot) {
            opened++;
          }
          held.set(entry.symbol, {
            cash: 0,
            floor:
              config.exit.kind === 'atrFloor'
                ? lot === undefined || config.exit.reArm
                  ? bar.close - config.exit.atrMultiple * entry.atr
                  : lot.floor
                : -Infinity,
            lastPrice: bar.close,
            shares,
            symbol: entry.symbol,
          });
        }
      } else {
        const toBuy = tradeable.filter(entry => !held.has(entry.symbol));
        const slotsFree = config.topN - held.size;
        const perName = slotsFree > 0 ? cash / slotsFree : 0;

        for (const entry of toBuy) {
          const bar = universe.series.get(entry.symbol)?.bars.get(day);
          if (!bar || perName <= 0 || cash < perName) {
            continue;
          }
          cash -= perName;
          opened++;
          held.set(entry.symbol, {
            cash: 0,
            floor: config.exit.kind === 'atrFloor' ? bar.close - config.exit.atrMultiple * entry.atr : -Infinity,
            lastPrice: bar.close,
            shares: (perName / bar.close) * (1 - config.costPerSide),
            symbol: entry.symbol,
          });
        }
      }
    }

    for (const [symbol, lot] of held) {
      const bar = universe.series.get(symbol)?.bars.get(day);
      if (bar) {
        lot.lastPrice = bar.close;
      }
      if (bar && bar.low <= lot.floor) {
        /* A gap through the floor fills at the open, not at the floor it jumped over. */
        cash += lot.shares * Math.min(lot.floor, bar.open) * (1 - config.costPerSide);
        held.delete(symbol);
        stopped++;
      }
    }

    const value = cash + [...held.values()].reduce((sum, lot) => sum + valueOf(lot, day), 0);
    if (value > 0) {
      curve.push(value);
    }
  }

  const lastDay = universe.days.at(-1) ?? '';
  const wealth =
    cash + [...held.values()].reduce((sum, lot) => sum + valueOf(lot, lastDay) * (1 - config.costPerSide), 0);

  return {
    curve,
    drawdown: maxDrawdown(curve),
    rebalances: rebalances.size,
    stoppedPct: opened === 0 ? 0 : (stopped / opened) * 100,
    wealth,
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
