import type {Instrument} from './cliBroker.js';

/** Matches the search against every name an instrument goes by, because brokers differ in which ones they publish. */
export async function searchInstruments(listInstruments: (query: string) => Promise<Instrument[]>, search: string) {
  const query = search.toLowerCase();

  return (await listInstruments(search)).filter(instrument =>
    [instrument.ticker, instrument.symbol ?? '', instrument.name, instrument.isin ?? ''].some(field =>
      field.toLowerCase().includes(query)
    )
  );
}
