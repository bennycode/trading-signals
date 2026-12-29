import {EventEmitter} from 'node:events';
import type {StringValue} from 'ms';
import {ms} from 'ms';
import type {BatchedCandle, OneMinuteBatchedCandle} from './BatchedCandle.js';
import {ONE_MINUTE_IN_MS} from './BatchedCandle.js';
import type {Candle} from '../broker/Broker.js';
import {addToBatch, adjustCandle} from './addToBatch.js';
import {formatBatchedCandle, getHighAndLow, toCandle} from './candleConversions.js';
import {createBatchedCandle} from './createBatchedCandle.js';

type EventMap = {
  batchedCandle: [candle: BatchedCandle];
};

export class CandleBatcher extends EventEmitter<EventMap> {
  #batch: Candle[] = [];
  readonly #desiredIntervalInMillis: number;
  #startedMidInterval: boolean | undefined;

  constructor(desiredIntervalInMillis: number) {
    super();
    this.#desiredIntervalInMillis = desiredIntervalInMillis;
  }

  get present() {
    return this.#batch.length;
  }

  static amountOfCandles(intervalInMillis: number | StringValue, timespanInMillis: number | StringValue) {
    const interval: number = typeof intervalInMillis === 'number' ? intervalInMillis : ms(intervalInMillis);
    const timespan: number = typeof timespanInMillis === 'number' ? timespanInMillis : ms(timespanInMillis);
    return timespan / interval;
  }

  static isBatchedCandle(candle: Candle | BatchedCandle): candle is BatchedCandle {
    return typeof candle.open !== 'string';
  }

  static isOneMinuteCandle(candle: BatchedCandle): candle is OneMinuteBatchedCandle {
    return candle.sizeInMillis === ONE_MINUTE_IN_MS;
  }

  static createOneMinuteBatchedCandle(batch: Candle[]): OneMinuteBatchedCandle {
    return {
      ...CandleBatcher.createBatchedCandle(batch, ONE_MINUTE_IN_MS),
      sizeInMillis: ONE_MINUTE_IN_MS,
    };
  }

  static readonly createBatchedCandle = createBatchedCandle;

  /**
   * Add candles that should be batched. Once enough candles have been added, the function will return a batched
   * candle.
   *
   * Example: If you aim for a 1-hour batch, and you include 15-minute candles, this function will produce a 1-hour
   * candle once you've added four sets of 15-minute candles.
   *
   * When the first candle arrives mid-interval, e.g. at 10:20 for hourly batches, the minutes before it are missing, so
   * that first batch is dropped instead of being returned as if it were complete.
   */
  addToBatch(candle: Candle | BatchedCandle): BatchedCandle | undefined {
    const exchangeCandle = CandleBatcher.isBatchedCandle(candle) ? CandleBatcher.toCandle(candle) : candle;
    this.#startedMidInterval ??= exchangeCandle.openTimeInMillis % this.#desiredIntervalInMillis !== 0;
    const {currentBatchArray, newBatch} = CandleBatcher.add(exchangeCandle, this.#batch, this.#desiredIntervalInMillis);
    this.#batch = currentBatchArray;

    if (!newBatch) {
      return undefined;
    }

    if (this.#startedMidInterval) {
      this.#startedMidInterval = false;
      return undefined;
    }

    this.emit('batchedCandle', newBatch);
    return newBatch;
  }

  static batchMany(candles: Candle[], desiredIntervalInMillis: number): BatchedCandle[] {
    if (candles.length === 0) {
      return [];
    }
    const batchesArray: BatchedCandle[] = [];
    let currentBatchArray: Candle[] = [];
    for (const candle of candles) {
      const addCandle = CandleBatcher.add(candle, currentBatchArray, desiredIntervalInMillis);
      if (addCandle.newBatch !== undefined) {
        batchesArray.push(addCandle.newBatch);
      }
      currentBatchArray = addCandle.currentBatchArray;
    }
    if (currentBatchArray.length !== 0) {
      batchesArray.push(CandleBatcher.createBatchedCandle(currentBatchArray, desiredIntervalInMillis));
    }
    return batchesArray;
  }

  /**
   * Create a new candle which starts at the beginning of the desired interval (even when beginning candles have been
   * missed). Because of this fix, we won't get a shifted chart when candles are missing within an interval.
   */
  static readonly adjustCandle = adjustCandle;

  static readonly add = addToBatch;

  static toBatchedCandles(candles: Candle[]): BatchedCandle[] {
    const [first] = candles;
    return first ? CandleBatcher.batchMany(candles, first.sizeInMillis) : [];
  }

  static toBatchedCandle(candle: Candle): BatchedCandle {
    const [batched] = CandleBatcher.batchMany([candle], candle.sizeInMillis);
    if (!batched) {
      throw new Error('One candle always batches into one candle of the same size');
    }
    return batched;
  }

  static toCandles(candles: BatchedCandle[]): Candle[] {
    return candles.map(CandleBatcher.toCandle);
  }

  static readonly toCandle = toCandle;

  static override toString(candle: BatchedCandle) {
    return formatBatchedCandle(candle);
  }

  static readonly getHighAndLow = getHighAndLow;
}
