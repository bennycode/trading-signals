import type {Candle, CandleImportRequest} from '../Broker.js';
import type {TradingPair} from '../TradingPair.js';
import type {AlpacaBars} from './AlpacaBars.js';
import {AlpacaBrokerMapper} from './AlpacaBrokerMapper.js';
import {createAlpacaSymbol} from './alpacaSymbol.js';

/** Every page of a pair's bars. */
export async function readAlpacaCandles(
  source: AlpacaBars,
  pair: TradingPair,
  isCrypto: boolean,
  request: CandleImportRequest
): Promise<Candle[]> {
  const candles: Candle[] = [];
  let pageToken: string | null | undefined = undefined;

  do {
    const {bars, next_page_token} = await source.getPage(pair, {isCrypto, pageToken, request});
    for (const bar of Object.values(bars).flat()) {
      candles.push(AlpacaBrokerMapper.toCandle(bar, pair, request.intervalInMillis));
    }
    pageToken = next_page_token;
  } while (pageToken);

  return candles;
}

/** The newest bars, oldest first, including the one still forming. */
export async function readNewestAlpacaCandles(
  source: AlpacaBars,
  pair: TradingPair,
  isCrypto: boolean,
  intervalInMillis: number
): Promise<Candle[]> {
  const symbol = createAlpacaSymbol(pair, isCrypto);
  const {bars} = await source.getLatest(symbol, isCrypto);

  const latestBar = bars[symbol];
  if (!latestBar) {
    throw new Error(`Alpaca returned no latest bar for "${symbol}"`);
  }

  /*
   * The bars/latest endpoint only dates the newest 1-minute bar, so the window is aligned to the
   * requested interval here. Two intervals of it rather than one: Alpaca serves the bar that is
   * still forming, and a window holding only that bar would send the caller back for another
   * request to reach the newest closed one.
   */
  const latestBarStart = new Date(latestBar.t).getTime();
  const candles = await readAlpacaCandles(source, pair, isCrypto, {
    intervalInMillis,
    startTimeFirstCandle: new Date(latestBarStart - intervalInMillis * 2).toISOString(),
    startTimeLastCandle: new Date(latestBarStart).toISOString(),
  });

  if (candles.length === 0) {
    throw new Error(`Alpaca returned no candles for ${pair.asString('/')}.`);
  }

  return [...candles].sort((a, b) => a.openTimeInMillis - b.openTimeInMillis);
}

/** The newest closed candles of the US equities among the pairs, by pair. The rest are left out. */
export async function readRecentStockCandles(
  source: AlpacaBars,
  pairs: readonly TradingPair[],
  options: {
    count: number;
    intervalInMillis: number;
    isForming: (candle: Candle, nowInMillis: number) => boolean;
  }
): Promise<Map<string, Candle[]>> {
  const {count, intervalInMillis, isForming} = options;
  const byPair = new Map(
    pairs.filter(pair => pair.counter === 'USD').map(pair => [createAlpacaSymbol(pair, false), pair])
  );
  const [feedSymbol] = byPair.keys();
  if (count <= 0 || feedSymbol === undefined) {
    return new Map();
  }

  const bySymbol = await source.getForPairs(byPair, {count, feedSymbol, intervalInMillis});
  const nowInMillis = Date.now();
  for (const [key, candles] of bySymbol) {
    const sorted = [...candles].sort((a, b) => a.openTimeInMillis - b.openTimeInMillis);
    const newest = sorted.at(-1);
    /* The endpoint serves the bar that is still being built, which no public accessor may return. */
    const closed = newest && isForming(newest, nowInMillis) ? sorted.slice(0, -1) : sorted;
    bySymbol.set(key, closed.slice(-count));
  }
  return bySymbol;
}
