import Big from 'big.js';
import {OrderSide} from '@typedtrader/exchange';
import {describe, expect, it} from 'vitest';
import {PerformanceCalculator} from './PerformanceCalculator.js';

describe('PerformanceCalculator risk-adjusted metrics', () => {
  it('calculates Sharpe and Sortino from consecutive equity returns', () => {
    const equityCurve = ['100', '110', '99', '118.8'].map(value => new Big(value));

    expect(PerformanceCalculator.calculateSharpeRatio(equityCurve)?.toNumber()).toBeCloseTo(0.534522, 6);
    expect(PerformanceCalculator.calculateSortinoRatio(equityCurve)?.toNumber()).toBeCloseTo(1.154701, 6);
  });

  it('calculates the largest peak-to-trough drawdown as a positive percentage', () => {
    const equityCurve = ['100', '120', '90', '108', '80', '100'].map(value => new Big(value));

    expect(PerformanceCalculator.calculateMaxDrawdown(equityCurve).toNumber()).toBeCloseTo(33.333333, 6);
  });

  it('reports no risk ratio when insufficient or zero-variance data leaves nothing to divide by', () => {
    const flatEquityCurve = ['100', '100', '100'].map(value => new Big(value));

    expect(
      PerformanceCalculator.calculateSharpeRatio([]),
      'a curve with fewer than two points yields no returns to measure'
    ).toBeNull();
    expect(PerformanceCalculator.calculateSharpeRatio(flatEquityCurve), 'zero variance has no deviation').toBeNull();
    expect(
      PerformanceCalculator.calculateSortinoRatio(flatEquityCurve),
      'zero downside deviation has nothing to divide by'
    ).toBeNull();
    expect(
      PerformanceCalculator.calculateMaxDrawdown(flatEquityCurve).toFixed(),
      'a flat curve genuinely never declines, so zero is a real drawdown rather than a missing value'
    ).toBe('0');
  });

  it('never ranks a curve without losses below one that lost money', () => {
    const flawless = ['100', '101', '102', '103', '104'].map(value => new Big(value));
    const lossy = ['100', '104', '99', '106', '104'].map(value => new Big(value));

    expect(
      PerformanceCalculator.calculateSortinoRatio(flawless),
      'no losing candle means no downside deviation, so the ratio is absent rather than zero'
    ).toBeNull();
    expect(
      PerformanceCalculator.calculateSortinoRatio(lossy)?.toNumber(),
      'a curve that did lose money has a measurable downside, so it stays comparable'
    ).toBeCloseTo(0.423669, 6);
  });

  it('averages every sell of a position that is closed in parts', () => {
    const advice = {amount: '5', amountIn: 'base', side: 'SELL', type: 'MARKET'} as const;
    const trade = (side: OrderSide, price: string, size: string) => ({
      advice,
      fee: new Big(0),
      openTimeInISO: '2026-01-01T00:00:00.000Z',
      price: new Big(price),
      side,
      size: new Big(size),
    });
    const trades = [
      trade(OrderSide.BUY, '100', '10'),
      trade(OrderSide.SELL, '90', '5'),
      trade(OrderSide.SELL, '130', '5'),
    ];

    expect(
      PerformanceCalculator.calculateWinRate(trades).toFixed(),
      'the exits at 90 and 130 average 110, above the entry at 100'
    ).toBe('100');
  });

  it('counts a gain that the fees used up as a loss', () => {
    const advice = {amount: '10', amountIn: 'base', side: 'SELL', type: 'MARKET'} as const;
    const trade = (side: OrderSide, price: string, size: string, fee: string) => ({
      advice,
      fee: new Big(fee),
      openTimeInISO: '2026-01-01T00:00:00.000Z',
      price: new Big(price),
      side,
      size: new Big(size),
    });
    const usedUp = [trade(OrderSide.BUY, '100', '10', '2.5'), trade(OrderSide.SELL, '100.4', '10', '2.51')];
    const profitable = [trade(OrderSide.BUY, '100', '10', '2.5'), trade(OrderSide.SELL, '100.6', '10', '2.515')];
    const even = [trade(OrderSide.BUY, '100', '10', '2.5'), trade(OrderSide.SELL, '100.5', '10', '2.5')];
    const partlySold = [trade(OrderSide.BUY, '100', '10', '2.5'), trade(OrderSide.SELL, '100.4', '5', '1.255')];

    expect(PerformanceCalculator.calculateWinRate(usedUp).toFixed(), 'earns 4.00 and pays 5.01 in fees').toBe('0');
    expect(PerformanceCalculator.calculateStreaks(usedUp)).toEqual({maxLossStreak: 1, maxWinStreak: 0});
    expect(PerformanceCalculator.calculateWinRate(profitable).toFixed(), 'earns 6.00 and pays 5.015 in fees').toBe(
      '100'
    );
    expect(PerformanceCalculator.calculateStreaks(profitable)).toEqual({maxLossStreak: 0, maxWinStreak: 1});
    expect(PerformanceCalculator.calculateWinRate(even).toFixed(), 'earns 5.00 and pays 5.00 in fees').toBe('0');
    expect(
      PerformanceCalculator.calculateWinRate(partlySold).toFixed(),
      'half the position earns 2.00 and pays 2.505, its half of the entry fee included'
    ).toBe('0');
  });

  it('reports no Sharpe ratio for a perfectly steady winner', () => {
    const steadyGain = ['100', '110', '121'].map(value => new Big(value));

    expect(
      PerformanceCalculator.calculateSharpeRatio(steadyGain),
      'a constant +10% per candle has zero variance, and zero would read as no edge at all'
    ).toBeNull();
  });
});
