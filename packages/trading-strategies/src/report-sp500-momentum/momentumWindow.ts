import {SP500_TIMEZONE} from '../util/sp500Tickers.js';

const WEEKEND_SHIFT_TO_MONDAY: Record<number, number> = {
  0: 1, // Sunday → Monday
  6: 2, // Saturday → Monday
};

/**
 * Anchored in UTC on purpose: the result must not drift with the server's local
 * timezone. Skips weekends only — market holidays are absorbed by the multi-day
 * price-fetch window, which takes the first available bar at or after this date.
 */
function firstTradingDayOfMonth(year: number, monthIndex: number): Date {
  const date = new Date(Date.UTC(year, monthIndex, 1));
  date.setUTCDate(date.getUTCDate() + (WEEKEND_SHIFT_TO_MONDAY[date.getUTCDay()] ?? 0));
  return date;
}

/**
 * Reads which calendar month an instant falls in *at the exchange*, not on the server.
 * Late on the 31st in New York is already the 1st in UTC, so a server-local read would
 * roll the report a day early; resolving in {@link SP500_TIMEZONE} keeps it on the US
 * market calendar.
 */
export function getExchangeYearMonth(isoTimestamp: string, timeZone: string): {month: number; year: number} {
  const fields = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      calendar: 'gregory',
      month: '2-digit',
      numberingSystem: 'latn',
      timeZone,
      year: 'numeric',
    })
      .formatToParts(new Date(isoTimestamp))
      .map(part => [part.type, part.value])
  );
  return {month: Number(fields.month), year: Number(fields.year)};
}

/**
 * The 12-1 window of Jegadeesh & Titman (1993): drop the most recent (current) month to
 * sidestep short-term reversal, end the formation window at the start of the prior month,
 * and begin it twelve months earlier.
 */
export function getMomentumWindow(exchangeYear: number, exchangeMonth: number): {pastDate: Date; recentDate: Date} {
  const recentDate = firstTradingDayOfMonth(exchangeYear, exchangeMonth - 2);
  const pastDate = firstTradingDayOfMonth(recentDate.getUTCFullYear() - 1, recentDate.getUTCMonth());
  return {pastDate, recentDate};
}
