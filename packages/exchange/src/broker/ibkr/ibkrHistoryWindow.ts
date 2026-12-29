import {ms} from 'ms';

/**
 * Every bar size IBKR serves. `1m` is one month, which is why one minute is spelled `1min`.
 *
 * @see https://www.interactivebrokers.com/campus/ibkr-api-page/cpapi-v1/#hmds-historical-bars
 */
export const BAR_SIZES: readonly {bar: string; millis: number}[] = [
  {bar: '1m', millis: ms('30d')},
  {bar: '1w', millis: ms('7d')},
  {bar: '1d', millis: ms('1d')},
  {bar: '8h', millis: ms('8h')},
  {bar: '4h', millis: ms('4h')},
  {bar: '3h', millis: ms('3h')},
  {bar: '2h', millis: ms('2h')},
  {bar: '1h', millis: ms('1h')},
  {bar: '30min', millis: ms('30m')},
  {bar: '15min', millis: ms('15m')},
  {bar: '10min', millis: ms('10m')},
  {bar: '5min', millis: ms('5m')},
  {bar: '3min', millis: ms('3m')},
  {bar: '2min', millis: ms('2m')},
  {bar: '1min', millis: ms('1m')},
];

/** The IBKR bar string for an interval, which must be one of its supported sizes. */
export function toBarSize(intervalInMillis: number): string {
  const match = BAR_SIZES.find(size => size.millis === intervalInMillis);

  if (!match) {
    const supported = BAR_SIZES.map(size => size.bar).join(', ');
    throw new Error(`IBKR has no bar size for an interval of ${intervalInMillis} ms. Supported: ${supported}.`);
  }

  return match.bar;
}

/**
 * IBKR anchors a history window at its end and takes the span as a `period` string, so a
 * start/end request becomes "this many days back from the end". Rounded up, and never below a
 * day, because a window shorter than one trading session still has to reach the last close.
 */
export function toPeriod(spanInMillis: number): string {
  const days = Math.max(1, Math.ceil(spanInMillis / ms('1d')));
  return `${days}d`;
}

/** IBKR's anchor format, `YYYYMMDD-HH:mm:ss` in UTC. */
export function toStartTime(date: Date): string {
  const [calendar, clock] = date.toISOString().split('T');
  return `${calendar?.replaceAll('-', '')}-${clock?.slice(0, 8)}`;
}
