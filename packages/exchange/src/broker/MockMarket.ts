import Big from 'big.js';
import type {Candle} from './Broker.js';
import {getCandlesUntil, type MarketDataSource} from './MarketDataSource.js';
import type {TradingPair} from './TradingPair.js';

/** What a {@link BrokerMock} knows of the market: the candles replayed so far and the time they imply. */
export class MockMarket {
  #currentCandle: Candle | undefined;
  /** The newest close of each instrument, by `pair.asString('/')`, which prices its orders. */
  readonly #lastCloses = new Map<string, Big>();
  readonly #marketData: Pick<MarketDataSource, 'getCandles'> | undefined;
  #startTime: string | undefined;

  constructor(marketData: Pick<MarketDataSource, 'getCandles'> | undefined) {
    this.#marketData = marketData;
  }

  get time(): string {
    return this.#currentCandle?.openTimeInISO ?? this.#startTime ?? new Date().toISOString();
  }

  set startTime(timeInISO: string) {
    this.#startTime = timeInISO;
  }

  get latestCandle(): Candle {
    if (!this.#currentCandle) {
      throw new Error('No candle has been processed yet');
    }
    return this.#currentCandle;
  }

  see(candle: Candle): void {
    this.#currentCandle = candle;
    this.#lastCloses.set(`${candle.base}/${candle.counter}`, new Big(candle.close));
  }

  lastClose(pair: TradingPair): Big | undefined {
    return this.#lastCloses.get(pair.asString('/'));
  }

  /** The candles that closed before {@link time}. */
  async recentCandles(pair: TradingPair, count: number, intervalInMillis: number): Promise<Candle[]> {
    if (!this.#marketData) {
      return [];
    }
    const nowInMillis = Date.parse(this.time);
    return getCandlesUntil(this.#marketData, pair, count, intervalInMillis, nowInMillis - intervalInMillis);
  }
}
