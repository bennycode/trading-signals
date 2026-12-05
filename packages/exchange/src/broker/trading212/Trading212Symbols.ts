import {TradingPair} from '../TradingPair.js';
import type {Instrument} from './api/schema/InstrumentSchema.js';

const keyOf = (symbol: string, currency: string) => `${symbol}/${currency}`;

/** Where one symbol has several listings, the US one is the one the symbol names on its own. */
const outranks = (candidate: Instrument, current: Instrument | undefined) =>
  current === undefined || (candidate.ticker.endsWith('_US_EQ') && !current.ticker.endsWith('_US_EQ'));

/**
 * Translates between the symbols the market uses (`META/USD`) and Trading212's own tickers
 * (`FB_US_EQ`), from the instrument list. The ticker is not the symbol with a suffix: it keeps the
 * name an instrument was listed under, so a renamed company keeps its old ticker.
 *
 * Every instrument gets one name, which is also how its position is reported, so two listings never
 * share one: a symbol listed more than once (Shopify in New York and Toronto, Cyberark beside a London
 * ETF) names its US listing, and every other listing keeps its ticker as its name (`SHOP_CA_EQ`).
 */
export class Trading212Symbols {
  readonly #byTicker: ReadonlyMap<string, Instrument>;
  /** The listing each symbol names on its own. */
  readonly #named = new Map<string, Instrument>();
  /** The listing a symbol names in a currency, so `SHOP/CAD` still finds Toronto. */
  readonly #byListing = new Map<string, Instrument>();

  constructor(instruments: readonly Instrument[]) {
    this.#byTicker = new Map(instruments.map(instrument => [instrument.ticker, instrument]));
    for (const instrument of instruments) {
      const symbol = instrument.shortName;
      if (!symbol) {
        continue;
      }
      const listing = keyOf(symbol, instrument.currencyCode);
      if (outranks(instrument, this.#byListing.get(listing))) {
        this.#byListing.set(listing, instrument);
      }
      if (outranks(instrument, this.#named.get(symbol))) {
        this.#named.set(symbol, instrument);
      }
    }
  }

  /** The instrument a pair names, by its symbol, or by its Trading212 ticker as pairs were named before. */
  instrumentOf(pair: TradingPair): Instrument | undefined {
    return this.#byListing.get(keyOf(pair.base, pair.counter)) ?? this.#byTicker.get(pair.base);
  }

  /** The Trading212 ticker of a pair, or its base unchanged when no instrument is known by it. */
  tickerOf(pair: TradingPair): string {
    return this.instrumentOf(pair)?.ticker ?? pair.base;
  }

  /** The currency a Trading212 ticker trades in. */
  currencyOf(ticker: string): string | undefined {
    return this.#byTicker.get(ticker)?.currencyCode;
  }

  /** The one name of a Trading212 ticker, as strategies know it and as its position is reported. */
  symbolOf(ticker: string): string {
    const instrument = this.#byTicker.get(ticker);
    const symbol = instrument?.shortName;
    return symbol && this.#named.get(symbol) === instrument ? symbol : ticker;
  }

  /** The pair under its one name, whichever way it was named. */
  pairOf(pair: TradingPair): TradingPair {
    const instrument = this.instrumentOf(pair);
    return instrument ? new TradingPair(this.symbolOf(instrument.ticker), instrument.currencyCode) : pair;
  }

  /**
   * The pair as a market-data feed knows it: the symbol of whichever listing it is. A ticker missing
   * from the list loses its `_<COUNTRY>_<TYPE>` suffix instead, so `BRK_B_US_EQ` asks for `BRK.B`.
   */
  marketPairOf(pair: TradingPair): TradingPair {
    const instrument = this.instrumentOf(pair);
    if (instrument?.shortName) {
      return new TradingPair(instrument.shortName, instrument.currencyCode);
    }
    const segments = pair.base.split('_');
    return new TradingPair(segments.length > 2 ? segments.slice(0, -2).join('.') : pair.base, pair.counter);
  }
}
