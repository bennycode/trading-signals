import {TradingPair} from '../TradingPair.js';
import type {Instrument} from './api/schema/InstrumentSchema.js';

const keyOf = (symbol: string, currency: string) => `${symbol}/${currency}`;

/**
 * Translates between the symbols the market uses (`META/USD`) and Trading212's own tickers
 * (`FB_US_EQ`), from the instrument list. The ticker is not the symbol with a suffix: it keeps the
 * name an instrument was listed under, so a renamed company keeps its old ticker.
 *
 * A symbol and currency can name two instruments, like Cyberark in New York and a London ETF quoted in
 * dollars. The US listing gets the symbol, and the other keeps its ticker as its name, so every
 * instrument has exactly one name and translating it there and back gives the same instrument.
 */
export class Trading212Symbols {
  readonly #byTicker: ReadonlyMap<string, Instrument>;
  readonly #bySymbol: ReadonlyMap<string, Instrument>;

  constructor(instruments: readonly Instrument[]) {
    this.#byTicker = new Map(instruments.map(instrument => [instrument.ticker, instrument]));
    const bySymbol = new Map<string, Instrument>();
    for (const instrument of instruments) {
      if (!instrument.shortName) {
        continue;
      }
      const key = keyOf(instrument.shortName, instrument.currencyCode);
      if (!bySymbol.has(key) || instrument.ticker.endsWith('_US_EQ')) {
        bySymbol.set(key, instrument);
      }
    }
    this.#bySymbol = bySymbol;
  }

  /** The instrument a pair names, by its symbol, or by its Trading212 ticker as pairs were named before. */
  instrumentOf(pair: TradingPair): Instrument | undefined {
    return this.#bySymbol.get(keyOf(pair.base, pair.counter)) ?? this.#byTicker.get(pair.base);
  }

  /** The Trading212 ticker of a pair, or its base unchanged when no instrument is known by it. */
  tickerOf(pair: TradingPair): string {
    return this.instrumentOf(pair)?.ticker ?? pair.base;
  }

  /** The currency a Trading212 ticker trades in. */
  currencyOf(ticker: string): string | undefined {
    return this.#byTicker.get(ticker)?.currencyCode;
  }

  /** The name strategies know a Trading212 ticker by. */
  symbolOf(ticker: string): string {
    const instrument = this.#byTicker.get(ticker);
    const symbol = instrument?.shortName;
    if (!instrument || !symbol) {
      return ticker;
    }
    return this.#bySymbol.get(keyOf(symbol, instrument.currencyCode)) === instrument ? symbol : ticker;
  }

  /** The pair as strategies name it, whichever way it was named. */
  pairOf(pair: TradingPair): TradingPair {
    const instrument = this.instrumentOf(pair);
    return instrument ? new TradingPair(this.symbolOf(instrument.ticker), instrument.currencyCode) : pair;
  }
}
