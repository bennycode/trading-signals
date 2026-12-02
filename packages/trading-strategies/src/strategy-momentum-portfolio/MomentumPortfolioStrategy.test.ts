import {describe, expect, it, vi} from 'vitest';
import type {MomentumBar} from '../portfolio-momentum/momentumPortfolio.js';
import {barsFromHistory} from '../portfolio-momentum/replayIntervalStrategy.js';
import type {TriggerContext, TriggerVenue} from '../strategy/StrategyTrigger.js';
import {SP500_TICKERS} from '../util/sp500Tickers.js';
import {MomentumPortfolioSchema, MomentumPortfolioStrategy, windowKey} from './MomentumPortfolioStrategy.js';

/** Real tickers, because the strategy ranks the index's own universe and ignores anything else. */
const UNIVERSE = SP500_TICKERS.slice(0, 25);
/** Ranked last of the 25, so it is held but outside a top twenty and has to be sold. */
const OUTSIDE_THE_RANKING = UNIVERSE[24];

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

/**
 * A venue holding a history that reaches up to now, so the strategy's own fetch and ranking run for
 * real. Bars arrive through `getStockBars` rather than through a mocked `fetchMomentumBars`: a
 * module-level mock is shared by every test in the file, which the project's concurrent runner and
 * `restoreMocks` turn into cross-test interference.
 */
function venue(overrides: Partial<TriggerVenue> = {}): TriggerVenue {
  const history = risingUniverse(UNIVERSE, 400);
  /* Dated so the newest bar is today's, since the strategy only asks for bars up to its own clock. */
  const shift = Date.now() - Date.parse(`${history.days[399]}T00:00:00Z`);
  const shifted = new Map(
    [...history.bySymbol].map(([symbol, bars]) => [
      symbol,
      bars.map(bar => ({...bar, day: new Date(Date.parse(`${bar.day}T00:00:00Z`) + shift).toISOString().slice(0, 10)})),
    ])
  );
  return {
    getAccount: () => Promise.resolve({cash: '100000', equity: '100000'}),
    getOrders: () => Promise.resolve([]),
    getPositions: () => Promise.resolve([]),
    getStockBars: barsFromHistory(shifted),
    ...overrides,
  };
}

function context(overrides: Partial<TriggerContext> = {}): TriggerContext {
  return {
    api: venue(),
    broker: {cancelOpenOrders: vi.fn(), placeMarketOrder: vi.fn(), placeStopOrder: vi.fn()},
    now: Date.now,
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
  });

  it('does nothing once the window it is on has already been traded', async () => {
    const getStockBars = vi.fn(venue().getStockBars);
    const strategy = new MomentumPortfolioStrategy(MomentumPortfolioSchema.parse({}));
    strategy.restoreState({lastWindow: windowKey(Date.now())});

    await strategy.onTrigger(context({api: venue({getStockBars})}));

    expect(getStockBars, 'the month is done, so an hourly tick must not re-rank or re-trade it').not.toHaveBeenCalled();
  });

  it('reports the orders it would place and places none while dryRun is on', async () => {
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
    const strategy = new MomentumPortfolioStrategy(MomentumPortfolioSchema.parse({dryRun: false}));
    const messages: string[] = [];
    strategy.onMessage = text => messages.push(text);
    const ctx = context({
      api: venue({
        /* Equity is in the account, but none of it has settled yet. */
        getAccount: () => Promise.resolve({cash: '0', equity: '100000'}),
        getPositions: () =>
          Promise.resolve([
            {avg_entry_price: '100', current_price: '100', qty: '10', symbol: OUTSIDE_THE_RANKING ?? ''},
          ]),
      }),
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
    const strategy = new MomentumPortfolioStrategy(MomentumPortfolioSchema.parse({dryRun: false}));
    const ctx = context({
      api: venue({getOrders: () => Promise.resolve([{symbol: UNIVERSE[0] ?? '', type}])}),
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

  /** A tick inside a month the strategy has already traded, which is when floors go out. */
  function tradedMonth(overrides: Partial<TriggerVenue> = {}) {
    const strategy = new MomentumPortfolioStrategy(MomentumPortfolioSchema.parse({atrMultiple: 2, dryRun: false}));
    strategy.restoreState({floors: {[UNIVERSE[0] ?? '']: '90.00'}, lastWindow: windowKey(Date.now())});
    const ctx = context({
      api: venue({
        getPositions: () =>
          Promise.resolve([{avg_entry_price: '100', current_price: '100', qty: '7', symbol: UNIVERSE[0] ?? ''}]),
        ...overrides,
      }),
    });
    return {ctx, strategy};
  }

  it('rests a floor under a holding once the rebalance that earned it has filled', async () => {
    const {ctx, strategy} = tradedMonth();

    await strategy.onTrigger(ctx);

    expect(
      ctx.broker.placeStopOrder,
      'the floor is what the month’s ranking decided to protect with'
    ).toHaveBeenCalledWith(expect.objectContaining({base: UNIVERSE[0]}), expect.objectContaining({stopPrice: '90.00'}));
  });

  it('leaves a floor that is already resting alone', async () => {
    const {ctx, strategy} = tradedMonth({
      getOrders: () => Promise.resolve([{symbol: UNIVERSE[0] ?? '', type: 'stop'}]),
    });

    await strategy.onTrigger(ctx);

    expect(
      ctx.broker.placeStopOrder,
      'an hourly tick must not stack a second stop on a position that already has one'
    ).not.toHaveBeenCalled();
  });

  it('waits for the rebalance to fill before sizing a floor against the position', async () => {
    const {ctx, strategy} = tradedMonth({
      getOrders: () => Promise.resolve([{symbol: UNIVERSE[1] ?? '', type: 'market'}]),
    });

    await strategy.onTrigger(ctx);

    expect(
      ctx.broker.placeStopOrder,
      'a stop sized against a position still being built would protect the wrong number of shares'
    ).not.toHaveBeenCalled();
  });
});
