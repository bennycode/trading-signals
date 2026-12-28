import {ms} from 'ms';
import {describe, expect, it} from 'vitest';
import type {Candle} from '@typedtrader/market-data';
import {closesOnItsOpeningDate, isSessionBarForming} from './sessionBar.js';

/** Alpaca stamps a US daily bar at midnight New York, which is 05:00Z outside summer time. */
function dailyBar(openTimeInISO: string): Candle {
  return {
    base: 'NET',
    close: '331.28',
    counter: 'USD',
    high: '331.795',
    low: '304.56',
    open: '310.15',
    openTimeInISO,
    openTimeInMillis: Date.parse(openTimeInISO),
    sizeInMillis: ms('1d'),
    volume: '356976',
  };
}

const at = (iso: string) => Date.parse(iso);

describe('isSessionBarForming', () => {
  const monday = dailyBar('2026-11-30T05:00:00.000Z');

  it('withholds the session while it is still trading', () => {
    expect(isSessionBarForming(monday, ms('1d'), at('2026-11-30T18:00:00.000Z'))).toBe(true);
  });

  it('releases the session once the UTC date has rolled past its open', () => {
    expect(
      isSessionBarForming(monday, ms('1d'), at('2026-12-01T00:00:00.000Z')),
      'the clock test withheld a closed session until 05:00Z the next morning'
    ).toBe(false);
  });

  /*
   * The regression this exists for: the stamp is 05:00Z, so `open + interval` lands at 05:00Z the
   * following day and a trail run after the 21:00Z close read the previous session's high.
   */
  it('does not wait a further five hours after midnight UTC', () => {
    const justAfterMidnight = at('2026-12-01T00:30:00.000Z');

    expect(monday.openTimeInMillis + ms('1d') > justAfterMidnight, 'what the inherited test concluded').toBe(true);
    expect(isSessionBarForming(monday, ms('1d'), justAfterMidnight), 'what the session test concludes').toBe(false);
  });

  it('falls back to the clock for an interval below a day', () => {
    const minuteBar = {...dailyBar('2026-11-30T20:59:00.000Z'), sizeInMillis: ms('1m')};

    expect(isSessionBarForming(minuteBar, ms('1m'), at('2026-11-30T20:59:30.000Z'))).toBe(true);
    expect(isSessionBarForming(minuteBar, ms('1m'), at('2026-11-30T21:00:00.000Z'))).toBe(false);
  });

  it('falls back to the clock for a session that outlasts its own UTC day', () => {
    const sydney = dailyBar('2026-11-30T23:00:00.000Z');

    expect(
      isSessionBarForming(sydney, ms('1d'), at('2026-12-01T00:00:00.000Z')),
      'a date comparison would release an ASX bar two hours into its session'
    ).toBe(true);
  });
});

describe('closesOnItsOpeningDate', () => {
  it.each([
    {expected: true, label: 'Alpaca winter stamp', openTimeInISO: '2026-11-30T05:00:00.000Z'},
    {expected: true, label: 'Alpaca summer stamp', openTimeInISO: '2026-06-30T04:00:00.000Z'},
    {expected: true, label: 'IBKR US session open', openTimeInISO: '2026-11-30T14:30:00.000Z'},
    {expected: true, label: 'crypto midnight stamp', openTimeInISO: '2026-11-30T00:00:00.000Z'},
    {expected: false, label: 'ASX, which straddles midnight', openTimeInISO: '2026-11-30T23:00:00.000Z'},
  ])('$label', ({expected, openTimeInISO}) => {
    expect(closesOnItsOpeningDate(Date.parse(openTimeInISO))).toBe(expected);
  });
});
