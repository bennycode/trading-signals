import {ATR} from 'trading-signals';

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
   * Smallest average range, as a percent of price, a name may have to be eligible. This is the one
   * screen on top of the 12-1 return, so the ranking is not purely the published one, and it is here
   * on purpose: a name pinned near a takeover price ranks highly on a year of return while having no
   * move left in it, and a floor set from a range that small sits inside the noise it is meant to
   * ignore.
   *
   * It also keeps the floor arithmetic out of trouble, though only as a side effect of being a
   * percentage: a floor is placed in whole cents, and one that rounds onto the price counts as
   * already breached, which sells the holding the moment its buy fills. That needs two ranges to come
   * to less than half a cent, which this threshold rules out at any share price the universe holds —
   * not because the name was screened out for it, but because two ranges are at least a percent of
   * the price once it is.
   *
   * Lowering it toward zero gives a ranking closer to Jegadeesh & Titman while giving up both.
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
