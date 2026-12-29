import type {StringValue} from 'ms';

/*
 * What the card asks, what each answer is worth, and how a total becomes a verdict. Kept apart
 * from the machinery that reads it off bars, so a weight or a band edge can be argued with
 * without reading the indicator plumbing.
 */

/** Kind of evidence a check draws on, used to tell broad agreement from one loud voice. */
export type WeaknessCategory = 'momentum' | 'relative' | 'trend' | 'volatility' | 'volume';

export type WeaknessCheckName =
  | 'atrExpandingWhileFalling'
  | 'bearishDivergence'
  | 'brokenBelowFastAverage'
  | 'distribution'
  | 'lowerHighsAndLows'
  | 'relativeStrength'
  | 'rsiBearRange'
  | 'volumeLineFalling';

/**
 * One comparison a check made, kept so a reader can see whether it missed by a mile or by a hair.
 * A bare `fired: false` cannot be reviewed: price 25% under a still-rising average and price a
 * cent under it are the same answer until the numbers are on the page.
 */
export type WeaknessMeasure = {
  /**
   * How far {@link WeaknessMeasure.reading} sits from {@link WeaknessMeasure.limit}, in percent of
   * the limit, rounded to two decimals because it is read rather than computed with. Negative means
   * below the limit. `null` where a percentage would be meaningless, as against a zero line.
   */
  deviationPercent: number | null;
  /**
   * Which instrument of the card the reading comes off, named as a trader would say it: `SMA 50`,
   * `RSI 14`, `MACD`, `OBV`. It carries the period, since every one of them is configurable and a
   * row that says `SMA 50` about a 20-bar average would be a lie.
   */
  indicator: string;
  /** What the two numbers are, short enough to scan down a column. */
  label: string;
  /** The line this check watches: an average, a band, a threshold, or the window's own opening. */
  limit: number;
  reading: number;
};

export type WeaknessCheck = {
  category: WeaknessCategory;
  /**
   * `null` when the window held nothing to read the check against, which is not the same answer as
   * `false`: an unread check deducts nothing, so it flatters the score by its own weight.
   */
  fired: boolean | null;
  /** Empty for a check that could not be read at all, since it compared nothing. */
  measures: WeaknessMeasure[];
  /**
   * The check in plain words, as a question whose "yes" is the bad answer. {@link
   * WeaknessCheck.name} stays the domain term a trader would look up, such as a death cross; this
   * is what it means for anyone reading the card rather than maintaining it.
   */
  question: string;
  name: WeaknessCheckName;
  weight: number;
};

export type WeaknessVerdict = 'distribution' | 'downtrend' | 'noise' | 'weakening';

export type HealthReport = {
  /**
   * Open of the last bar the checks read. A score with no date on it cannot be compared with the
   * next one, and a feed that withholds the session still forming makes the latest bar older than
   * the moment of the reading.
   */
  asOf: string;
  checks: WeaknessCheck[];
  /**
   * What is left of a clean chart once the fired checks are deducted, out of 100. It reads like a
   * credit score: 100 is an instrument with nothing against it, 0 is one with the whole set
   * against it.
   */
  health: number;
  /**
   * Set when every check that fired draws on the same kind of evidence, and `null` once two or
   * more kinds agree. One category talking to itself is weaker than its total suggests, which is
   * the judgement a plain number cannot carry.
   */
  soleCategory: WeaknessCategory | null;
  /** Bar size the checks were read on, so a stored reading says what it is a reading of. */
  timeframe: StringValue;
  /**
   * Weight of the checks that had nothing to read, so {@link HealthReport.health} is optimistic by
   * up to this many points. A reading of 60 with 15 unread covers everything from 45 to 60.
   */
  unreadWeight: number;
  verdict: WeaknessVerdict;
};
