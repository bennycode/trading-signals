import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import Big from 'big.js';
import {z} from 'zod';
import {AlpacaBrokerMock, CandleBatcher, CandleSchema, ONE_MINUTE_IN_MS, TradingPair} from '@typedtrader/exchange';
import type {Candle, OneMinuteBatchedCandle, OrderSide} from '@typedtrader/exchange';
import {BacktestExecutor} from '../backtest/BacktestExecutor.js';
import type {BacktestConfig} from '../backtest/BacktestConfig.js';
import type {BacktestResult} from '../backtest/BacktestResult.js';
import {AccountLedger} from '../account/AccountLedger.js';
import {AccountRuntime, type CandleStrategy} from '../account/AccountRuntime.js';
import {InMemoryOrderJournal} from '../account/OrderJournal.js';
import {OrderRouter} from '../account/OrderRouter.js';
import {InMemoryOwnershipStore} from '../account/OwnershipStore.js';
import type {TradingSessionStrategy} from '../trader/index.js';

export {ONE_MINUTE_IN_MS};

export const tradingPair = new TradingPair('BTC', 'USDT');

export interface Balances {
  baseBalance: string;
  counterBalance: string;
}

/** Holding a whole unit of the base asset, which is what a close rule needs to have anything to sell. */
export const holdingFromTheStart: Balances = {baseBalance: '1', counterBalance: '0'};

/** Flat with cash to spend, which is what an open rule needs. */
export const flatWithCash: Balances = {baseBalance: '0', counterBalance: '50000'};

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

/**
 * `history` is what the strategy's own warm-up asks the broker for, which is separate from the
 * candles it is tested on: bars dated before the first of those, as a real exchange would serve.
 */
function brokerOptions(
  balances: Balances,
  history: readonly Candle[]
): ConstructorParameters<typeof AlpacaBrokerMock>[0] {
  return {
    balances: new Map([
      ['BTC', {available: new Big(balances.baseBalance), hold: new Big(0)}],
      ['USDT', {available: new Big(balances.counterBalance), hold: new Big(0)}],
    ]),
    marketData: {
      getCandles: async (_pair, {startTimeFirstCandle, startTimeLastCandle}) =>
        history.filter(
          candle =>
            candle.openTimeInMillis >= Date.parse(startTimeFirstCandle) &&
            candle.openTimeInMillis <= Date.parse(startTimeLastCandle)
        ),
    },
  };
}

export function createBroker(balances: Balances, history: Candle[] = []) {
  return new AlpacaBrokerMock(brokerOptions(balances, history));
}

export async function backtest(
  strategy: TradingSessionStrategy,
  candles: Candle[],
  balances: Balances,
  history: Candle[] = []
): Promise<BacktestResult> {
  const config: BacktestConfig = {broker: createBroker(balances, history), candles, strategy, tradingPair};
  return new BacktestExecutor(config).execute();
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

/**
 * The arguments a mock was called with, failing loudly when that call never happened. Reading
 * `mock.calls[0]` directly hands back a possibly-missing tuple, which a test then destructures
 * into values that silently read as `undefined`.
 */
export function callArgs<Args extends unknown[]>(mock: {mock: {calls: Args[]}}, index = 0): Args {
  const call = mock.mock.calls[index];
  if (!call) {
    throw new Error(`Expected call #${index + 1}, but the mock was called ${mock.mock.calls.length} time(s)`);
  }
  return call;
}

/** Trades reduced to what a trader would compare: direction, size and price, in order. */
export function tradeLog(result: BacktestResult): string[] {
  return result.trades.map(trade => `${trade.side} ${trade.size.toFixed()} @ ${trade.price.toFixed()}`);
}

/** What a run of a strategy comes to, whichever path ran it. */
export type RunOutcome = {
  readonly finalBaseBalance: Big;
  readonly finalCounterBalance: Big;
  readonly trades: readonly {readonly price: Big; readonly side: OrderSide; readonly size: Big}[];
};

/**
 * A run reduced to what a trader would compare: each trade, and what is held at the end. Numbers
 * are cut to eight significant digits, so a different but equal representation cannot change it.
 */
export function summary(run: RunOutcome): string {
  const shown = (value: Big) => (value.eq(0) ? '0' : value.prec(8, Big.roundHalfUp).toFixed());
  return [
    ...run.trades.map(trade => `${trade.side} ${shown(trade.size)} @ ${shown(trade.price)}`),
    `end: ${shown(run.finalCounterBalance)} ${tradingPair.counter}, ${shown(run.finalBaseBalance)} ${tradingPair.base}`,
  ].join('\n');
}

/** The mock broker with the one thing a live session needs that a backtest does not: a candle stream. */
class ReplayBroker extends AlpacaBrokerMock {
  static readonly CANDLE_TOPIC = 'replayed-candles';

  async watchCandles(): Promise<string> {
    return ReplayBroker.CANDLE_TOPIC;
  }

  unwatchCandles(topicId: string): void {
    this.removeAllListeners(topicId);
  }
}

function isCandleHandler(listener: unknown): listener is (candle: Candle) => Promise<void> {
  return typeof listener === 'function';
}

/**
 * The same run as {@link backtest}, live on an {@link AccountRuntime} instead: candles arrive on a
 * stream, fills on another, and the strategy decides from the account's ledger and has its orders
 * carried out by the router. The broker fills orders exactly as it does for a backtest, so any
 * difference in the outcome is a difference between the two paths, not between two markets.
 *
 * Each candle is awaited until the runtime has finished with it, which is what a real minute between
 * candles gives a live strategy. A failure ends the run, because the monitor tells the user there.
 */
export async function liveReplay(
  strategy: CandleStrategy,
  candles: readonly Candle[],
  balances: Balances,
  history: readonly Candle[] = []
): Promise<RunOutcome & {ordersPlaced: number}> {
  const broker = new ReplayBroker(brokerOptions(balances, history));
  if (candles[0]) {
    broker.setStartTime(candles[0].openTimeInISO);
  }
  const clock = {now: candles[0]?.openTimeInMillis ?? 0};
  const now = () => clock.now;
  const ledger = new AccountLedger({broker, store: new InMemoryOwnershipStore()});
  const router = new OrderRouter({broker, journal: new InMemoryOrderJournal(), ledger, now});
  // A candle strategy reads only its own instrument's history.
  const market = {
    getRecentCandles: broker.getRecentCandles.bind(broker),
    getRecentCandlesForPairs: async () => new Map(),
  };
  const runtime = new AccountRuntime({candles: broker, ledger, market, now, router});
  const trades: {price: Big; side: OrderSide; size: Big}[] = [];
  let failed = false;
  let ordersPlaced = 0;
  runtime.on('fill', (_id, fill) =>
    trades.push({price: new Big(fill.price), side: fill.side, size: new Big(fill.size)})
  );
  // As live: a failed decision is retried on the next candle, while a refused order stops the strategy.
  runtime.on('refused', () => {
    failed = true;
  });
  const placed = strategy.onOutcome?.bind(strategy);
  strategy.onOutcome = outcome => {
    ordersPlaced += outcome.flatMap(({outcomes}) => outcomes).filter(result => result.status === 'placed').length;
    return placed?.(outcome);
  };

  const stop = await runtime.addOnCandles(strategy, {id: 'replay', pair: tradingPair});
  for (const candle of candles) {
    clock.now = candle.openTimeInMillis;
    broker.processCandle(candle);
    await Promise.all(
      broker
        .listeners(ReplayBroker.CANDLE_TOPIC)
        .filter(isCandleHandler)
        .map(handle => handle(candle))
    );
    // The runtime decides in turns; its turn settling means the candle and the fills before it are done.
    await runtime.settled('replay');
    if (failed) {
      break;
    }
  }
  await stop({cancelOpenOrders: true});
  await ledger.stop();

  const held = await broker.getAvailableBalances(tradingPair);
  return {finalBaseBalance: held.base, finalCounterBalance: held.counter, ordersPlaced, trades};
}
