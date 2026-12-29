import type {WeaknessCategory, WeaknessCheckName} from './HealthReport.js';

/*
 * What the card asks, what each answer is worth, and how a total becomes a verdict. Kept apart
 * from the machinery that reads it off bars, so a weight or a band edge can be argued with
 * without reading the indicator plumbing.
 */

/**
 * Every check the card reads, with the plain question it answers and what a "yes" deducts from full
 * health. A check weighs more when it is hard to argue with on its own terms: price making lower
 * highs and lower lows needs no parameter and no threshold, while an average range that widens
 * needs a period and a window to be read at all.
 *
 * The questions are worded so that "yes" is always the bad answer, because a reader scanning a card
 * should not have to work out which way each check points.
 *
 * Each one has to tell the reader something the others do not. A moving-average cross and a MACD
 * zero line both restate where price sits against its own averages, which two checks here already
 * read and read earlier, so neither is on the card; a tag of a Bollinger band is as often a bounce
 * as a breakdown, so that is not either.
 *
 * The seven checks read from the instrument's own bars are a closed budget of 100. Relative
 * strength deducts on top of that budget rather than inside it, and health is floored at 0: a card
 * given a benchmark must not read a breakdown as healthier than the same card without one.
 */
export const CHECKS = [
  {
    category: 'relative',
    name: 'relativeStrength',
    question: 'Is it losing ground to its benchmark?',
    weight: 15,
  },
  {
    category: 'trend',
    name: 'lowerHighsAndLows',
    question: 'Is price making lower highs and lower lows?',
    weight: 23,
  },
  {
    category: 'trend',
    name: 'brokenBelowFastAverage',
    question: 'Has price broken below its fast average?',
    weight: 15,
  },
  {
    category: 'momentum',
    name: 'rsiBearRange',
    question: 'Does momentum stall short of overbought and reach oversold?',
    weight: 12,
  },
  {
    category: 'momentum',
    name: 'bearishDivergence',
    question: 'Is a new high being made on less force than the last one?',
    weight: 10,
  },
  {
    category: 'volume',
    name: 'distribution',
    question: 'Is trade heavier on down bars than on up bars?',
    weight: 17,
  },
  {
    category: 'volume',
    name: 'volumeLineFalling',
    question: 'Is the volume line falling while price holds up?',
    weight: 15,
  },
  {
    category: 'volatility',
    name: 'atrExpandingWhileFalling',
    question: 'Are ranges widening as price falls?',
    weight: 8,
  },
] as const satisfies readonly {
  category: WeaknessCategory;
  name: WeaknessCheckName;
  question: string;
  weight: number;
}[];
