/*
 * Auth failure, auth timeout, symbol limit and insufficient subscription. A connection limit (406)
 * can clear as a previous socket times out, so it gets the same retry as other transient failures.
 */
const permanentErrors = new Set(['402', '404', '405', '409', 'unauthorized']);

export function isPermanentLoginError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && permanentErrors.has(String(error.code));
}
