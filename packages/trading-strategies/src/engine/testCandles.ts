import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {z} from 'zod';
import {CandleBatcher, CandleSchema, ONE_MINUTE_IN_MS, TradingPair} from '@typedtrader/exchange';
import type {Candle, OneMinuteBatchedCandle} from '@typedtrader/exchange';

export const tradingPair = new TradingPair('BTC', 'USDT');

/**
 * How long a test gets when it replays {@link loadCandles}. Ten thousand candles through two
 * strategies is slower than Vitest allows by default, and slower again under coverage: the live
 * replay reads the account and routes through the ledger on every candle, about ten times slower on
 * a CI runner with coverage than on a laptop.
 */
export const WEEK_LONG_TIMEOUT = 90_000;

/** A week of real one-minute candles, for comparing a ported strategy against the class it replaces. */
export function loadCandles(): Candle[] {
  const file = join(import.meta.dirname, '../backtest/candles/BNB_USDT_2021_02_19_1_week.json');
  return z.array(CandleSchema).parse(JSON.parse(readFileSync(file, 'utf8')));
}

/** A run of identical one-minute candles, so indicators warm up without the price moving. */
export function flatCandles(count: number, price: string, startAt = 0): Candle[] {
  return Array.from({length: count}, (_, index) => ({
    base: 'BTC',
    close: price,
    counter: 'USDT',
    high: price,
    low: price,
    open: price,
    openTimeInISO: new Date(startAt + index * ONE_MINUTE_IN_MS).toISOString(),
    openTimeInMillis: startAt + index * ONE_MINUTE_IN_MS,
    sizeInMillis: ONE_MINUTE_IN_MS,
    volume: '1',
  }));
}

/**
 * One minute of price action in the shape a strategy receives it, for the few tests that drive
 * `onCandle` directly because they need to change the account between candles.
 */
export function batched(candle: Candle): OneMinuteBatchedCandle {
  const {sizeInMillis: _ignored, ...batchedCandle} = CandleBatcher.toBatchedCandle(candle);
  return {...batchedCandle, sizeInMillis: ONE_MINUTE_IN_MS};
}

/** One-minute candles that walk through the given prices in order. */
export function candlesAt(prices: string[], startAt = 0): Candle[] {
  return prices.flatMap((price, index) => flatCandles(1, price, startAt + index * ONE_MINUTE_IN_MS));
}

/** Daily bars walking through the given closes, the last of them closing before `endBefore`. */
export function dailyCandles(closes: string[], endBefore: number): Candle[] {
  const oneDayInMillis = 24 * 60 * ONE_MINUTE_IN_MS;

  return closes.map((close, index) => {
    const openTimeInMillis = endBefore - (closes.length - index) * oneDayInMillis;
    const price = parseFloat(close);
    return {
      base: 'BTC',
      close,
      counter: 'USDT',
      high: String(price + 1),
      low: String(price - 1),
      open: close,
      openTimeInISO: new Date(openTimeInMillis).toISOString(),
      openTimeInMillis,
      sizeInMillis: oneDayInMillis,
      volume: '1',
    };
  });
}
