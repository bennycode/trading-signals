import {ms} from 'ms';
import type {Candle} from '@typedtrader/market-data';

/**
 * The longest regular cash-equity session any venue runs, which is what decides whether a bar's
 * UTC date can stand in for its session. The widest are Xetra and Euronext at 8.5 hours
 * (09:00-17:30 CET), so nine hours is above every one of them and still below the 9.5 hours a
 * US bar leaves in its own UTC day. Extended-hours books run far longer, but a daily bar covers
 * the regular session.
 */
export const MAX_SESSION_MS = ms('9h');

/**
 * Whether a session starting at this instant must end before the UTC date rolls over, which is
 * what lets a date comparison answer for the session. Derived from the bar's own stamp, so it
 * needs neither a venue calendar nor another call to the venue.
 */
export function closesOnItsOpeningDate(openInMillis: number): boolean {
  const open = new Date(openInMillis);
  const nextMidnightInMillis = Date.UTC(open.getUTCFullYear(), open.getUTCMonth(), open.getUTCDate() + 1);

  return nextMidnightInMillis - openInMillis >= MAX_SESSION_MS;
}

/**
 * Whether a bar is still being built, for a source that stamps a daily bar with its session open.
 *
 * `open + interval <= now` is the obvious test and the one {@link MarketDataSource} applies, but it
 * is wrong for such a daily bar: yesterday's closed session only "finishes" 24 hours later and
 * would be withheld for a whole trading day. A daily bar belongs to a session instead, and the UTC
 * date it opened on stands in for that session.
 *
 * That substitution is only sound while the session cannot outlast the UTC day it opened in, which
 * is what {@link closesOnItsOpeningDate} establishes. A venue that opens too late for that — ASX
 * runs 23:00-05:00 UTC — falls back to the clock, which reports the bar closed hours late rather
 * than hours early. Late is survivable; early hands a strategy half a session and is the one
 * outcome that must not happen.
 *
 * Shared because every venue reached so far stamps a daily bar this way: IBKR at the session open,
 * Alpaca at midnight New York. Only the brokers whose feed does so may apply it, so it stays an
 * opt-in helper rather than the base class's default.
 */
export function isSessionBarForming(candle: Candle, intervalInMillis: number, nowInMillis: number): boolean {
  if (intervalInMillis === ms('1d') && closesOnItsOpeningDate(candle.openTimeInMillis)) {
    const day = (millis: number) => new Date(millis).toISOString().slice(0, 10);
    return day(candle.openTimeInMillis) === day(nowInMillis);
  }

  return candle.openTimeInMillis + intervalInMillis > nowInMillis;
}
