import {TradingPair} from '../TradingPair.js';
import type {Instrument} from './api/schema/InstrumentSchema.js';

const keyOf = (symbol: string, currency: string) => `${symbol}/${currency}`;

const isUS = (instrument: Instrument) => instrument.ticker.endsWith('_US_EQ');

/**
 * Where one symbol has several listings, the US one is the one the symbol names on its own. Between two
 * listings abroad nothing decides, so `null` marks the symbol as naming neither.
 */
function pick(current: Instrument | null | undefined, candidate: Instrument): Instrument | null {
  if (current === undefined || (isUS(candidate) && (current === null || !isUS(current)))) {
    return candidate;
  }
  return current !== null && isUS(current) ? current : null;
}

/**
 * Translates between the symbols the market uses (`META/USD`) and Trading212's own tickers
 * (`FB_US_EQ`), from the instrument list. The ticker is not the symbol with a suffix: it keeps the
 * name an instrument was listed under, so a renamed company keeps its old ticker.
 *
 * Every instrument gets one name, which is also how its position is reported, so two listings never
 * share one: a symbol listed more than once (Shopify in New York and Toronto, Cyberark beside a London
 * ETF) names its US listing, and every other listing keeps its ticker as its name (`SHOP_CA_EQ`). A
 * symbol listed several times abroad only names none of them; each is traded by its ticker.
 */
export class Trading212Symbols {
  readonly #byTicker: ReadonlyMap<string, Instrument>;
  /** The listing each symbol names on its own, or `null` where two listings abroad share it. */
  readonly #named = new Map<string, Instrument | null>();
  /** The listing a symbol names in a currency, so `SHOP/CAD` still finds Toronto; `null` as above. */
  readonly #byListing = new Map<string, Instrument | null>();

  constructor(instruments: readonly Instrument[]) {
    this.#byTicker = new Map(instruments.map(instrument => [instrument.ticker, instrument]));
    // A position named like a currency (the ETF called USD) would be read as the account's cash.
    const currencies = new Set(instruments.map(instrument => instrument.currencyCode));
    for (const instrument of instruments) {
      const symbol = instrument.shortName;
      if (!symbol) {
        continue;
      }
      const listing = keyOf(symbol, instrument.currencyCode);
      this.#byListing.set(listing, pick(this.#byListing.get(listing), instrument));
      if (!currencies.has(symbol)) {
        this.#named.set(symbol, pick(this.#named.get(symbol), instrument));
      }
    }
  }

  /**
   * The instrument a pair names, by its symbol, or by its Trading212 ticker as pairs were named before.
   * Throws for a symbol several listings abroad share, which would otherwise be traded, or priced by a
   * feed, as whatever else carries that symbol.
   */
  instrumentOf(pair: TradingPair): Instrument | undefined {
    const listed = this.#byListing.get(keyOf(pair.base, pair.counter));
    if (listed === null) {
      throw new Error(`"${pair.asString('/')}" names several Trading212 listings. Name it by its Trading212 ticker.`);
    }
    return listed ?? this.#byTicker.get(pair.base);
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
    const unique =
      symbol &&
      this.#named.get(symbol) === instrument &&
      this.#byListing.get(keyOf(symbol, instrument.currencyCode)) === instrument;
    return unique ? symbol : ticker;
  }

  /**
   * The pair under its one name, whichever way it was named. The currency stays as given, so a pair in
   * the wrong one is still refused where trading rules are read instead of quietly traded in another.
   */
  pairOf(pair: TradingPair): TradingPair {
    const instrument = this.instrumentOf(pair);
    // A ticker in another currency than its own is left as it is, since its symbol could name another listing there.
    return instrument?.currencyCode === pair.counter
      ? new TradingPair(this.symbolOf(instrument.ticker), pair.counter)
      : pair;
  }

  /**
   * The pair as a market-data feed knows it. Feeds know a symbol by its US listing, so only that one is
   * asked for by symbol: another listing would be sent the US prices. One on Xetra is asked for as
   * `EUNL.XETRA`, and any other by its ticker, which a feed that does not know it refuses. A US ticker
   * the list names no symbol for loses its suffix instead, so `BRK_B_US_EQ` asks for `BRK.B`.
   */
  marketPairOf(pair: TradingPair): TradingPair {
    const instrument = this.instrumentOf(pair);
    const ticker = instrument?.ticker ?? pair.base;
    if (instrument?.shortName && ticker.endsWith('d_EQ') && instrument.currencyCode === pair.counter) {
      return new TradingPair(`${instrument.shortName}.XETRA`, pair.counter);
    }
    if (!ticker.endsWith('_US_EQ')) {
      return new TradingPair(ticker, pair.counter);
    }
    return new TradingPair(instrument?.shortName ?? ticker.replace(/_US_EQ$/, '').replaceAll('_', '.'), pair.counter);
  }
}
