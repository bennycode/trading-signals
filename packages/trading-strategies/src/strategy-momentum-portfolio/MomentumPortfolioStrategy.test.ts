import {describe, expect, it, vi} from 'vitest';
import type {AlpacaAPI} from '@typedtrader/exchange';
import type {MomentumBar} from '../portfolio-momentum/momentumPortfolio.js';
import type {TriggerContext} from '../strategy/StrategyTrigger.js';
import type {fetchMomentumBars} from '../portfolio-momentum/fetchMomentumBars.js';

const fetchBars = vi.fn<typeof fetchMomentumBars>();
vi.mock(import('../portfolio-momentum/fetchMomentumBars.js'), () => ({
  fetchMomentumBars: (...args: Parameters<typeof fetchMomentumBars>) => fetchBars(...args),
}));

const {MomentumPortfolioSchema, MomentumPortfolioStrategy, windowKey} = await import('./MomentumPortfolioStrategy.js');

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
        /* A range proportional to price, so the ranking's minimum average range is met throughout. */
        return {close, day, high: close * 1.02, low: close * 0.98, open: close};
      })
    );
  });
  return {bySymbol, days};
}

function context(overrides: Partial<TriggerContext> = {}): TriggerContext {
  const api = {
    getAccount: vi.fn(() => Promise.resolve({cash: '100000', equity: '100000'})),
    getPositions: vi.fn(() => Promise.resolve([])),
  };
  return {
    api: api as unknown as AlpacaAPI,
    broker: {cancelOpenOrders: vi.fn(), placeMarketOrder: vi.fn()} as unknown as TriggerContext['broker'],
    ...overrides,
  };
}

describe('windowKey', () => {
  it('names the month a moment falls in, which is what one rebalance covers', () => {
    expect(windowKey(Date.UTC(2026, 10, 30, 23, 59))).toBe('2026-11');
  });
});

describe('MomentumPortfolioStrategy', () => {
  it('is driven by a clock rather than by one pair’s candles', () => {
    const strategy = new MomentumPortfolioStrategy(MomentumPortfolioSchema.parse({}));
    expect(strategy.trigger).toEqual({intervalMs: 60 * 60 * 1000, kind: 'interval'});
  });

  it('refuses the candle path outright instead of silently doing nothing with it', async () => {
    const strategy = new MomentumPortfolioStrategy(MomentumPortfolioSchema.parse({}));
    const candleDriven: {onCandle: (...args: never[]) => Promise<unknown>} = strategy;
    await expect(candleDriven.onCandle(...([{}, {}] as never[]))).rejects.toThrow('runs on a clock');
  });

  it('says what it needs when the account is not an Alpaca one', async () => {
    const strategy = new MomentumPortfolioStrategy(MomentumPortfolioSchema.parse({}));
    const messages: string[] = [];
    strategy.onMessage = text => messages.push(text);

    await strategy.onTrigger(context({api: undefined}));

    expect(messages[0]).toContain('needs an Alpaca account');
    expect(
      fetchBars,
      'a universe of bars is not worth fetching without a client to place against'
    ).not.toHaveBeenCalled();
  });

  it('does nothing once the window it is on has already been traded', async () => {
    const strategy = new MomentumPortfolioStrategy(MomentumPortfolioSchema.parse({}));
    strategy.restoreState({lastWindow: windowKey(Date.now())});

    await strategy.onTrigger(context());

    expect(fetchBars, 'the month is done, so an hourly tick must not re-rank or re-trade it').not.toHaveBeenCalled();
  });

  it('reports the orders it would place and places none while dryRun is on', async () => {
    const symbols = Array.from({length: 25}, (_, index) => `SYM${index}`);
    fetchBars.mockResolvedValue(risingUniverse(symbols, 400));

    const strategy = new MomentumPortfolioStrategy(MomentumPortfolioSchema.parse({}));
    const messages: string[] = [];
    strategy.onMessage = text => messages.push(text);
    const ctx = context();

    await strategy.onTrigger(ctx);

    const report = messages.join('\n');
    expect(report).toContain('dry run');
    expect(report, 'an empty account can only be filled by buying').toContain('BUY ');
    expect(ctx.broker.placeMarketOrder, 'a dry run must reach the venue with nothing').not.toHaveBeenCalled();
    expect(
      strategy.state?.['lastWindow'],
      'a month only counts as traded once orders went out, so a dry run must not consume it'
    ).toBeNull();
  });
});
