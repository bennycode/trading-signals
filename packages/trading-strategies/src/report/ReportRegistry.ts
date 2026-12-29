import type {AlpacaAPI} from '@typedtrader/exchange';
import type {Report} from './Report.js';
import {registry} from './reportEntries.js';

export function createReport(name: string, config: unknown, api?: AlpacaAPI): Report {
  const entry = registry[name];
  if (!entry) {
    throw new Error(`Unknown report "${name}". Available: ${getReportNames().join(', ')}`);
  }
  return entry.create(config, api);
}

/** Returns names of all registered reports */
export function getReportNames(): string[] {
  return Object.keys(registry);
}

/**
 * Returns names of reports that can currently be run.
 *
 * A report is available when `resolveConfig()` returns a non-undefined value. Reports that
 * require an exchange account at runtime return `{}` here, so they are always listed —
 * the calling command is expected to inject the account credentials before calling `createReport`.
 */
export function getAvailableReportNames(): string[] {
  return Object.entries(registry)
    .filter(([, entry]) => entry.resolveConfig() !== undefined)
    .map(([name]) => name);
}

/**
 * Resolves the base config for a report.
 *
 * Returns `undefined` when the report cannot be run (missing environment variables).
 * For account-required reports this returns an empty object `{}` — the caller must merge
 * the account credentials (`apiKey`/`apiSecret`) before passing the result to `createReport`.
 */
export function resolveReportConfig(name: string): Record<string, unknown> | undefined {
  const entry = registry[name];
  return entry?.resolveConfig();
}

/** Returns true if the report requires an exchange account (apiKey/apiSecret) at runtime */
export function reportRequiresAccount(name: string) {
  const entry = registry[name];
  return entry?.requiresAccount ?? false;
}
