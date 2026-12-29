import type {Candle} from '../Broker.js';
import {isSessionBarForming} from '../sessionBar.js';

/** Reads the newest bars and emits each closed one once, in order. */
export function createIbkrCandlePoll(options: {
  emit: (candle: Candle) => void;
  fromInMillis: number;
  intervalInMillis: number;
  read: () => Promise<Candle[]>;
}): () => Promise<void> {
  const {emit, fromInMillis, intervalInMillis, read} = options;
  let lastEmittedInMillis = fromInMillis - 1;

  return async () => {
    const bars = await read();
    const now = Date.now();
    const fresh = bars
      .filter(candle => candle.openTimeInMillis > lastEmittedInMillis)
      .filter(candle => !isSessionBarForming(candle, intervalInMillis, now))
      .sort((left, right) => left.openTimeInMillis - right.openTimeInMillis);

    for (const candle of fresh) {
      lastEmittedInMillis = candle.openTimeInMillis;
      emit(candle);
    }
  };
}
