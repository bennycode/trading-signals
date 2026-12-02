import {describe, expect, it} from 'vitest';
import {
  MomentumPortfolioSchema,
  MomentumPortfolioStrategy,
} from '../strategy-momentum-portfolio/MomentumPortfolioStrategy.js';
import {SP500_TICKERS} from '../util/sp500Tickers.js';
import type {MomentumBar} from './momentumPortfolio.js';
import {replayIntervalStrategy} from './replayIntervalStrategy.js';

/** A universe of rising names, long enough for the formation window and the average-range warm-up. */
function risingUniverse(symbols: readonly string[], barCount: number) {
  const days = Array.from({length: barCount}, (_, index) =>
    new Date(Date.UTC(2024, 0, 1 + index)).toISOString().slice(0, 10)
  );
  const bySymbol = new Map<string, MomentumBar[]>();
  symbols.forEach((symbol, rank) => {
    /* A different slope per name, so the ranking has something to order them by. */
    const slope = 1 + (symbols.length - rank) / 100;
    bySymbol.set(
      symbol,
      days.map((day, index) => {
        const close = 100 + index * slope;
        return {close, day, high: close * 1.02, low: close * 0.98, open: close};
      })
    );
  });
  return {bySymbol, days};
}

describe('replayIntervalStrategy', () => {
  it('drives the live decision through history and fills what it places', async () => {
    const {bySymbol, days} = risingUniverse(SP500_TICKERS.slice(0, 25), 500);
    const strategy = new MomentumPortfolioStrategy(MomentumPortfolioSchema.parse({dryRun: false}));

    const result = await replayIntervalStrategy({bySymbol, days, fromIndex: 440, startCash: 100_000, strategy});

    expect(result.curve, 'the account is marked once per replayed day').toHaveLength(days.length - 440);
    expect(result.fills, 'a portfolio starting in cash has to buy its way in').toBeGreaterThan(0);
    expect(
      result.messages.filter(text => text.includes('Momentum rebalance')).length,
      'the month gate is the strategy’s own, so a replay spanning three months reports in each'
    ).toBe(3);
    expect(
      result.wealth,
      'names that only rise, bought with the whole account, must end above the cash it started as'
    ).toBeGreaterThan(100_000);
  });

  it('answers each decision from the bars knowable on its own day, not from the whole history', async () => {
    const {bySymbol, days} = risingUniverse(SP500_TICKERS.slice(0, 25), 500);
    const strategy = new MomentumPortfolioStrategy(MomentumPortfolioSchema.parse({}));

    /* 270 bars in: one short of what the formation window plus the skip needs. */
    const result = await replayIntervalStrategy({bySymbol, days, fromIndex: 270, strategy});

    expect(
      result.messages[0],
      'the full history is in the input, so ranking on day 270 would only be possible by reading past it'
    ).toContain('Only 0 of 20 names ranked');
    expect(
      result.messages.some(text => text.includes('Momentum rebalance')),
      'and once enough days have passed the same decision goes through'
    ).toBe(true);
  });

  it('sells a holding through its resting floor, at the open when the market gapped past it', async () => {
    const {bySymbol, days} = risingUniverse(SP500_TICKERS.slice(0, 25), 500);
    /* A crash on the final sessions, far enough through a floor that the open is the honest fill. */
    for (const bars of bySymbol.values()) {
      for (const bar of bars.slice(-3)) {
        bar.open *= 0.5;
        bar.close *= 0.5;
        bar.high *= 0.5;
        bar.low *= 0.5;
      }
    }
    const strategy = new MomentumPortfolioStrategy(MomentumPortfolioSchema.parse({atrMultiple: 2, dryRun: false}));

    const result = await replayIntervalStrategy({bySymbol, days, fromIndex: 440, startCash: 100_000, strategy});

    expect(result.stopped, 'a halving goes through a floor set two average ranges down').toBeGreaterThan(0);
  });
});
