import type {BrokerKey, Instrument} from './cliBroker.js';

/**
 * The currency of an instrument named by its Trading212 ticker, or by its symbol, where the US listing
 * wins as it does when the broker translates the symbol. `--counter` picks any other listing, and has
 * to where a symbol is listed several times abroad only.
 */
function currencyOf(instruments: readonly Instrument[], name: string) {
  const bySymbol = instruments.filter(instrument => instrument.symbol === name);
  const found =
    instruments.find(instrument => instrument.ticker === name) ??
    bySymbol.find(instrument => instrument.ticker.endsWith('_US_EQ')) ??
    // Several listings abroad and none in the US: which one is meant is the user's to say, with --counter.
    (bySymbol.length === 1 ? bySymbol[0] : undefined);
  return found?.currency;
}

type CounterRequest = {
  key: BrokerKey;
  listInstruments: () => Promise<Instrument[]>;
  requested: string | undefined;
};

/** The currency a ticker is quoted in, unless the user named one. */
export async function resolveCounter(ticker: string, {key, listInstruments, requested}: CounterRequest) {
  const counter =
    requested ??
    /*
     * Only Trading212 needs the lookup: it lists instruments across European venues in their
     * own currencies. Alpaca and IBKR are US equities here, which quote in USD, and `--counter`
     * covers anything that is not.
     */
    (key === 'trading212' ? currencyOf(await listInstruments(), ticker) : 'USD');
  if (!counter?.trim()) {
    throw new Error(`Cannot resolve currency for "${ticker}". Use instruments <query> or --counter <currency>.`);
  }

  return counter;
}
