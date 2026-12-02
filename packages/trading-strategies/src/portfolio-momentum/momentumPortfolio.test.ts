import {describe, expect, it} from 'vitest';
import {
  DEFAULT_MOMENTUM_CONFIG,
  type MomentumBar,
  type MomentumConfig,
  maxDrawdown,
  rebalanceIndices,
  rankByMomentum,
  simulateBuyAndHold,
  simulateMomentumPortfolio,
  toUniverse,
} from './momentumPortfolio.js';

/** Weekdays from a start date, which is calendar enough for a ranking that counts positions. */
function tradingDays(count: number, from = '2024-01-01'): string[] {
  const days: string[] = [];
  const cursor = new Date(`${from}T00:00:00Z`);
  while (days.length < count) {
    if (cursor.getUTCDay() !== 0 && cursor.getUTCDay() !== 6) {
      days.push(cursor.toISOString().slice(0, 10));
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return days;
}

/** A series from closes, with a high and low a fixed fraction away so the range is predictable. */
function seriesFrom(closes: number[], days: string[], spread = 0.02): MomentumBar[] {
  return closes.map((close, index) => ({
    close,
    day: days[index] ?? '',
    high: close * (1 + spread),
    low: close * (1 - spread),
    open: close,
  }));
}

const CONFIG: MomentumConfig = {...DEFAULT_MOMENTUM_CONFIG, formationDays: 10, skipDays: 2, topN: 2};

describe('rankByMomentum', () => {
  const days = tradingDays(30);

  it('ranks by the formation window, best first', () => {
    const universe = toUniverse(
      new Map([
        [
          'FLAT',
          seriesFrom(
            Array.from({length: 30}, () => 100),
            days
          ),
        ],
        [
          'UP',
          seriesFrom(
            Array.from({length: 30}, (_, index) => 100 + index * 5),
            days
          ),
        ],
        [
          'DOWN',
          seriesFrom(
            Array.from({length: 30}, (_, index) => 200 - index * 5),
            days
          ),
        ],
      ]),
      days
    );

    const ranked = rankByMomentum(universe, 20, CONFIG).map(entry => entry.symbol);

    expect(ranked).toStrictEqual(['UP', 'FLAT', 'DOWN']);
  });

  /*
   * The "1" of 12-1. A name that collapsed in the skipped month must still rank on the twelve
   * months before it, which is the whole reason the window stops short of the decision.
   */
  it('ignores the skipped month', () => {
    const rising = Array.from({length: 30}, (_, index) => 100 + index * 5);
    const crashedLately = [...rising];
    /* Inside the two skipped days, so the window must not see it. */
    crashedLately[28] = 10;
    crashedLately[29] = 10;
    const universe = toUniverse(
      new Map([
        ['STEADY', seriesFrom(rising, days)],
        ['CRASHED', seriesFrom(crashedLately, days)],
      ]),
      days
    );

    const ranked = rankByMomentum(universe, 29, CONFIG);
    const scores = new Map(ranked.map(entry => [entry.symbol, Math.round(entry.returnPct)]));

    expect(scores.get('CRASHED'), 'scored on the twelve months before the crash, not on the crash').toBe(
      scores.get('STEADY')
    );
  });

  it('screens out a name pinned near a takeover price', () => {
    /*
     * Wilder's smoothing remembers the jump to the deal price for a long time, so the series needs
     * enough flat history after it for the range to decay to what the pinned stock actually does.
     */
    const longDays = tradingDays(120);
    const pinned = Array.from({length: 120}, (_, index) => (index < 2 ? 5 : 13.9));
    const universe = toUniverse(
      new Map([
        ['PINNED', seriesFrom(pinned, longDays, 0.0005)],
        [
          'NORMAL',
          seriesFrom(
            Array.from({length: 120}, (_, index) => 100 + index),
            longDays
          ),
        ],
      ]),
      longDays
    );

    const ranked = rankByMomentum(universe, 115, CONFIG).map(entry => entry.symbol);

    expect(ranked, 'a year of return with no range left is a deal closing, not momentum to buy').toStrictEqual([
      'NORMAL',
    ]);
  });

  it('ranks nothing until the formation window fits behind it', () => {
    const universe = toUniverse(
      new Map([
        [
          'UP',
          seriesFrom(
            Array.from({length: 30}, (_, i) => 100 + i),
            days
          ),
        ],
      ]),
      days
    );

    expect(rankByMomentum(universe, 5, CONFIG)).toStrictEqual([]);
  });
});

describe('rebalanceIndices', () => {
  const days = ['2024-01-02', '2024-01-03', '2024-02-01', '2024-02-02', '2024-03-01'];

  it('takes the first trading day of each month at or after the warm-up', () => {
    expect(rebalanceIndices(days, 1, 'monthly')).toStrictEqual([2, 4]);
  });

  it('takes every day when asked for daily', () => {
    expect(rebalanceIndices(days, 2, 'daily')).toStrictEqual([2, 3, 4]);
  });

  it('takes one day per week, keyed by its Monday', () => {
    const week = ['2024-01-02', '2024-01-03', '2024-01-08', '2024-01-09', '2024-01-15'];

    expect(rebalanceIndices(week, 0, 'weekly'), 'the 2nd and 3rd fall in one week').toStrictEqual([0, 2, 4]);
  });
});

describe('maxDrawdown', () => {
  it('measures the worst fall from a peak, not the fall from the start', () => {
    expect(maxDrawdown([100, 50, 200, 100])).toBeCloseTo(-0.5, 10);
  });
});

describe('simulateMomentumPortfolio', () => {
  const days = tradingDays(80);

  it('compounds across rebalances and holds the winners', () => {
    const universe = toUniverse(
      new Map([
        [
          'UP',
          seriesFrom(
            Array.from({length: 80}, (_, index) => 100 * 1.01 ** index),
            days
          ),
        ],
        [
          'UP2',
          seriesFrom(
            Array.from({length: 80}, (_, index) => 50 * 1.009 ** index),
            days
          ),
        ],
        [
          'DOWN',
          seriesFrom(
            Array.from({length: 80}, (_, index) => 200 * 0.99 ** index),
            days
          ),
        ],
      ]),
      days
    );

    const result = simulateMomentumPortfolio(universe, {...CONFIG, exit: {kind: 'none'}});

    expect(result.rebalances, 'eighty weekdays span about four months').toBeGreaterThan(1);
    expect(result.wealth, 'holding the two risers through a rising market has to make money').toBeGreaterThan(1);
    expect(result.stoppedPct, 'no floor was configured').toBe(0);
  });

  it('sells a holding that reaches its floor and keeps the cash until the next rebalance', () => {
    /* A decline over several days, so the floor can sell above the bottom; a one-bar gap cannot. */
    const closes = Array.from({length: 80}, (_, index) =>
      index < 40 ? 100 + index : Math.max(40, 140 - (index - 40) * 5)
    );
    const universe = toUniverse(
      new Map([
        ['CRASH', seriesFrom(closes, days)],
        [
          'STEADY',
          seriesFrom(
            Array.from({length: 80}, () => 100),
            days
          ),
        ],
      ]),
      days
    );

    const withFloor = simulateMomentumPortfolio(universe, {
      ...CONFIG,
      exit: {atrMultiple: 2, kind: 'atrFloor', reArm: false},
    });
    const without = simulateMomentumPortfolio(universe, {...CONFIG, exit: {kind: 'none'}});

    expect(withFloor.stoppedPct, 'the collapse has to trip a floor somewhere').toBeGreaterThan(0);
    expect(withFloor.wealth, 'selling before the bottom beats riding it down').toBeGreaterThan(without.wealth);
  });

  it("re-arms a survivor's floor only when asked to", () => {
    const climbing = Array.from({length: 80}, (_, index) => 100 * 1.02 ** index);
    const universe = toUniverse(
      new Map([
        ['UP', seriesFrom(climbing, days)],
        [
          'DOWN',
          seriesFrom(
            Array.from({length: 80}, (_, index) => 200 * 0.99 ** index),
            days
          ),
        ],
      ]),
      days
    );

    const fixed = simulateMomentumPortfolio(universe, {
      ...CONFIG,
      exit: {atrMultiple: 2, kind: 'atrFloor', reArm: false},
    });
    const reArmed = simulateMomentumPortfolio(universe, {
      ...CONFIG,
      exit: {atrMultiple: 2, kind: 'atrFloor', reArm: true},
    });

    expect(
      reArmed.stoppedPct,
      'a floor recomputed from a risen price sits closer to the market, so it trips more often'
    ).toBeGreaterThanOrEqual(fixed.stoppedPct);
  });

  it('trims a survivor back to an equal share rather than letting it run', () => {
    const universe = toUniverse(
      new Map([
        [
          'ROCKET',
          seriesFrom(
            Array.from({length: 80}, (_, index) => 100 * 1.05 ** index),
            days
          ),
        ],
        [
          'STEADY',
          seriesFrom(
            Array.from({length: 80}, (_, index) => 100 * 1.001 ** index),
            days
          ),
        ],
      ]),
      days
    );

    const equal = simulateMomentumPortfolio(universe, {...CONFIG, exit: {kind: 'none'}, weighting: 'equal'});
    const drift = simulateMomentumPortfolio(universe, {...CONFIG, exit: {kind: 'none'}, weighting: 'drift'});

    expect(drift.wealth, 'letting the rocket compound un-trimmed has to end up ahead').toBeGreaterThan(equal.wealth);
  });

  /* The bug this pins: a start index that reached only the benchmark scored two different windows. */
  it('starts trading no earlier than the index it is given', () => {
    const universe = toUniverse(
      new Map([
        [
          'UP',
          seriesFrom(
            Array.from({length: 80}, (_, index) => 100 * 1.01 ** index),
            days
          ),
        ],
        [
          'DOWN',
          seriesFrom(
            Array.from({length: 80}, (_, index) => 200 * 0.99 ** index),
            days
          ),
        ],
      ]),
      days
    );

    const whole = simulateMomentumPortfolio(universe, {...CONFIG, exit: {kind: 'none'}});
    const tail = simulateMomentumPortfolio(universe, {...CONFIG, exit: {kind: 'none'}}, 60);

    expect(tail.rebalances, 'a later start has fewer months to trade').toBeLessThan(whole.rebalances);
    expect(tail.wealth, 'and so cannot return what the whole window returned').not.toBe(whole.wealth);
  });

  it('values a holding whose prints stop at its last price rather than at zero', () => {
    const full = Array.from({length: 80}, (_, index) => 100 + index);
    const universe = toUniverse(
      new Map([
        ['ENDS', seriesFrom(full.slice(0, 60), days.slice(0, 60))],
        [
          'STEADY',
          seriesFrom(
            Array.from({length: 80}, () => 100),
            days
          ),
        ],
      ]),
      days
    );

    const result = simulateMomentumPortfolio(universe, {...CONFIG, exit: {kind: 'none'}});

    expect(
      result.drawdown,
      'valuing a delisted holding at zero fabricates a crash the holder never saw'
    ).toBeGreaterThan(-0.5);
  });
});

describe('simulateBuyAndHold', () => {
  it('is the benchmark measured over the same window', () => {
    const days = tradingDays(10);
    const bars = seriesFrom([100, 110, 120, 130, 140, 150, 160, 170, 180, 200], days);

    const result = simulateBuyAndHold(bars, days, 0, 0);

    expect(result.wealth).toBeCloseTo(2, 10);
  });
});

describe('simulateMomentumPortfolio', () => {
  it('reports no trades rather than an empty curve when the calendar is too short to rank on', () => {
    const days = ['2024-01-01', '2024-01-02'];
    const bySymbol = new Map([['AAPL', days.map(day => ({close: 100, day, high: 102, low: 98, open: 100}))]]);

    const result = simulateMomentumPortfolio(toUniverse(bySymbol, days), DEFAULT_MOMENTUM_CONFIG);

    expect(result.wealth, 'a window with no decision in it neither made nor lost anything').toBe(1);
    expect(result.rebalances, 'and it rebalanced nothing').toBe(0);
  });
});
