import {ms} from 'ms';
import type {BatchedCandle} from '../../candle/BatchedCandle.js';
import {CandleBatcher} from '../../candle/CandleBatcher.js';
import type {Candle} from '../Broker.js';
import type {TradingPair} from '../TradingPair.js';
import {AlpacaBrokerMapper} from './AlpacaBrokerMapper.js';
import type {Bar} from './api/schema/BarSchema.js';

/** Turns the always-1-minute bars of the stream into candles of the requested interval. */
export function createBarForwarder(options: {
  emit: (candle: BatchedCandle | Candle) => void;
  intervalInMillis: number;
  openTimeInISO: string;
  pair: TradingPair;
}) {
  const {emit, intervalInMillis, openTimeInISO, pair} = options;
  const batcher = new CandleBatcher(intervalInMillis);
  const smallestInterval = ms('1m');

  return (bar: Bar) => {
    const isNewer = new Date(bar.t).getTime() > new Date(openTimeInISO).getTime();
    if (!isNewer) {
      return;
    }
    const candle = AlpacaBrokerMapper.toCandle(bar, pair, smallestInterval);
    const finished = intervalInMillis === smallestInterval ? candle : batcher.addToBatch(candle);
    if (finished) {
      emit(finished);
    }
  };
}
