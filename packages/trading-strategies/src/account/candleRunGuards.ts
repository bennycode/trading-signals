import {CandleBatcher} from '@typedtrader/exchange';
import type {Candle, OneMinuteBatchedCandle, TradingPair} from '@typedtrader/exchange';
import type {Decision} from './AccountStrategy.js';

/** Strategies decide on one-minute candles; a feed that sends anything else is a wiring mistake. */
export function oneMinute(raw: Candle): OneMinuteBatchedCandle {
  const candle = CandleBatcher.isBatchedCandle(raw) ? raw : CandleBatcher.toBatchedCandle(raw);
  if (!CandleBatcher.isOneMinuteCandle(candle)) {
    throw new Error(`Strategies decide on 1-minute candles, but received one of ${candle.sizeInMillis} ms.`);
  }
  return candle;
}

/** A candle strategy trades the pair it was given, and nothing else. */
export function onlyOn(pair: TradingPair, decision: Decision): Decision {
  const elsewhere = decision.filter(entry => entry.pair.asString('/') !== pair.asString('/'));
  if (elsewhere.length > 0) {
    throw new Error(
      `A candle strategy on ${pair.asString('/')} decided about ${elsewhere.map(entry => entry.pair.asString('/')).join(', ')}.`
    );
  }
  return decision;
}
