import {describe, expect, it, vi} from 'vitest';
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
  return {
    api: {
      getAccount: () => Promise.resolve({cash: '100000', equity: '100000'}),
      getOrders: () => Promise.resolve([]),
      getPositions: () => Promise.resolve([]),
      getStockBars: () => Promise.resolve({bars: {}, next_page_token: null}),
    },
    broker: {cancelOpenOrders: vi.fn(), placeMarketOrder: vi.fn()},
    now: Date.now,
    ...overrides,
  };
}

describe('windowKey', () => {
  it('names the month a moment falls in, which is what one rebalance covers', () => {
    expect(windowKey(Date.UTC(2026, 10, 30, 23, 59))).toBe('2026-11');
  });
});

/*
 * Sequential: every test here drives the one module-level `fetchMomentumBars` mock, and the suite
 * runs concurrently with `restoreMocks` on. Run in parallel, one test's restore wipes another's call
 * records mid-flight and a `not.toHaveBeenCalled()` can be satisfied by a neighbour's call.
 */
describe('MomentumPortfolioStrategy', {concurrent: false}, () => {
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

  it('leaves the month open when the sells went out but the buys had to wait for the cash', async () => {
    const symbols = Array.from({length: 25}, (_, index) => `SYM${index}`);
    fetchBars.mockResolvedValue(risingUniverse(symbols, 400));

    const strategy = new MomentumPortfolioStrategy(MomentumPortfolioSchema.parse({dryRun: false}));
    const messages: string[] = [];
    strategy.onMessage = text => messages.push(text);
    const ctx = context({
      api: {
        /* Equity is in the account, but none of it has settled yet. */
        getAccount: () => Promise.resolve({cash: '0', equity: '100000'}),
        getOrders: () => Promise.resolve([]),
        getPositions: () =>
          Promise.resolve([{avg_entry_price: '100', current_price: '100', qty: '10', symbol: 'SYM24'}]),
        getStockBars: () => Promise.resolve({bars: {}, next_page_token: null}),
      },
    });

    await strategy.onTrigger(ctx);

    const report = messages.join('\n');
    expect(ctx.broker.placeMarketOrder, 'the name that left the ranking is sold on this tick').toHaveBeenCalledTimes(1);
    expect(report, 'a portfolio of crumbs is worse than waiting a tick').toContain('No buys');
    expect(
      strategy.state?.['lastWindow'],
      'a half-rebalanced portfolio must not be held for a month because the window was marked traded'
    ).toBeNull();
  });

  /** A tick that finds work in flight, with that work's order type as the venue reports it. */
  async function tickWithOpenOrder(type: string) {
    const symbols = Array.from({length: 25}, (_, index) => `SYM${index}`);
    fetchBars.mockResolvedValue(risingUniverse(symbols, 400));

    const strategy = new MomentumPortfolioStrategy(MomentumPortfolioSchema.parse({dryRun: false}));
    const ctx = context({
      api: {
        getAccount: () => Promise.resolve({cash: '100000', equity: '100000'}),
        getOrders: () => Promise.resolve([{symbol: 'SYM0', type}]),
        getPositions: () => Promise.resolve([]),
        getStockBars: () => Promise.resolve({bars: {}, next_page_token: null}),
      },
    });

    await strategy.onTrigger(ctx);
    return ctx.broker.placeMarketOrder;
  }

  it('waits rather than resending a plan whose orders are still in flight', async () => {
    expect(
      await tickWithOpenOrder('market'),
      'resending it hourly would cancel and requeue the same order until the venue opens'
    ).not.toHaveBeenCalled();
  });

  it('is not held up by a protective order resting under a holding', async () => {
    expect(
      await tickWithOpenOrder('stop'),
      'a floor rests for the life of the position, so reading it as work in flight would stop rebalancing for good'
    ).toHaveBeenCalled();
  });
});
