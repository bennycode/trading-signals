import type {StringValue} from 'ms';
import {CHECKS} from './chartHealthChecks.js';
import {FULL_HEALTH, classifyChartHealth, soleCategory} from './healthVerdict.js';
import type {Reading} from './checkReading.js';
import type {HealthReport, WeaknessCheckName} from './HealthReport.js';

/** Deducts every check that fired from full health. */
export function scoreReadings(
  readings: Record<WeaknessCheckName, Reading>,
  {asOf, timeframe}: {asOf: string; timeframe: StringValue}
): HealthReport {
  const checks = CHECKS.map(entry => ({
    category: entry.category,
    fired: readings[entry.name].fired,
    measures: readings[entry.name].measures,
    name: entry.name,
    question: entry.question,
    weight: entry.weight,
  }));
  const deducted = checks.reduce((sum, check) => (check.fired === true ? sum + check.weight : sum), 0);
  const health = Math.max(0, FULL_HEALTH - deducted);

  return {
    asOf,
    checks,
    health,
    soleCategory: soleCategory(checks),
    timeframe,
    unreadWeight: checks.reduce((sum, check) => (check.fired === null ? sum + check.weight : sum), 0),
    verdict: classifyChartHealth(health),
  };
}
