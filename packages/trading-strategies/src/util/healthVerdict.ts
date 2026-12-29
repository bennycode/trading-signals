import type {WeaknessCheck, WeaknessVerdict} from './HealthReport.js';

/*
 * What the card asks, what each answer is worth, and how a total becomes a verdict. Kept apart
 * from the machinery that reads it off bars, so a weight or a band edge can be argued with
 * without reading the indicator plumbing.
 */

/** Health of an instrument with no check against it, which every fired check deducts from. */
export const FULL_HEALTH = 100;

/**
 * Highest health that still reads as the named verdict, healthiest band first. No category can
 * deduct enough on its own to drag health down into the "downtrend" band, so a confirmed reading
 * always means that more than one kind of evidence agreed.
 */
const BANDS = [
  {minHealth: 76, verdict: 'noise'},
  {minHealth: 51, verdict: 'weakening'},
  {minHealth: 26, verdict: 'downtrend'},
  {minHealth: 0, verdict: 'distribution'},
] as const satisfies readonly {minHealth: number; verdict: WeaknessVerdict}[];

export function classifyChartHealth(health: number): WeaknessVerdict {
  const band = BANDS.find(candidate => health >= candidate.minHealth);
  return band ? band.verdict : 'distribution';
}

export function soleCategory(checks: readonly WeaknessCheck[]) {
  const categories = new Set(checks.filter(check => check.fired === true).map(check => check.category));
  const [only] = categories;

  return categories.size === 1 && only ? only : null;
}
