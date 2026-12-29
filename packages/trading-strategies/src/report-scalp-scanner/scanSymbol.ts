import type {Bar} from '@typedtrader/exchange';
import {ER} from 'trading-signals';
import {suggestScalpOffset} from '../strategy-scalp/suggestScalpOffset.js';

export interface ScanResult {
  symbol: string;
  er: number;
  atrPct: number;
  suggestedOffset: string;
}

interface DailyBar {
  close: number;
  high: number;
  low: number;
}

export function aggregateToDailyBars(bars: Bar[]): DailyBar[] {
  const dayMap = new Map<string, DailyBar>();

  for (const bar of bars) {
    const day = bar.t.slice(0, 10);
    const existing = dayMap.get(day);

    if (!existing) {
      dayMap.set(day, {close: bar.c, high: bar.h, low: bar.l});
    } else {
      if (bar.h > existing.high) {
        existing.high = bar.h;
      }
      if (bar.l < existing.low) {
        existing.low = bar.l;
      }
      existing.close = bar.c;
    }
  }

  return [...dayMap.values()];
}

/** Measures how directional and how volatile a stock was over the given days. */
export function scanSymbol(symbol: string, daily: DailyBar[], start: Date): ScanResult {
  const er = new ER(daily.length);
  for (const bar of daily) {
    er.add(bar);
  }

  const erValue = er.getResultOrThrow();

  // Compute ATR% for context
  const plainCandles = daily.map((bar, i) => ({
    base: symbol,
    close: String(bar.close),
    counter: 'USD',
    high: String(bar.high),
    low: String(bar.low),
    open: String(bar.close),
    openTimeInISO: new Date(start.getTime() + i * 86_400_000).toISOString(),
    openTimeInMillis: start.getTime() + i * 86_400_000,
    sizeInMillis: 86_400_000,
    volume: '0',
  }));

  let offsetStr = 'N/A';
  try {
    const offset = suggestScalpOffset(plainCandles);
    offsetStr = '$' + offset.toFixed(2);
  } catch {
    // Not enough data for ATR
  }

  // ATR approximation: average daily range / average price
  const avgRange = daily.reduce((sum, b) => sum + (b.high - b.low), 0) / daily.length;
  const avgPrice = daily.reduce((sum, b) => sum + b.close, 0) / daily.length;
  const atrPct = (avgRange / avgPrice) * 100;

  return {
    atrPct,
    er: erValue,
    suggestedOffset: offsetStr,
    symbol,
  };
}
