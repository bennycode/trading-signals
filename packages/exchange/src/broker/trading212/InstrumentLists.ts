import type {Instrument} from './api/schema/InstrumentSchema.js';
import {Trading212Symbols} from './Trading212Symbols.js';

type InstrumentList = {at: number; instruments: Promise<Instrument[]>; symbols: Promise<Trading212Symbols>};

/** Every Trading212 broker's instrument list, by environment, shared across the process. */
const lists = new Map<'demo' | 'live', InstrumentList>();

export const InstrumentLists = {
  clear(): void {
    lists.clear();
  },

  /** The environment's list, fetched with `fetch` when there is none yet or it is old; a failed fetch is dropped. */
  of(environment: 'demo' | 'live', fetch: () => Promise<Instrument[]>): InstrumentList {
    const cached = lists.get(environment);
    if (cached && Date.now() - cached.at < InstrumentLists.TTL_MS) {
      return cached;
    }
    const instruments = fetch();
    const list = {at: Date.now(), instruments, symbols: instruments.then(all => new Trading212Symbols(all))};
    lists.set(environment, list);
    // Handled here once, so a failure nobody asked the symbols for does not go unhandled; callers still see it.
    list.symbols.catch(() => {
      if (lists.get(environment) === list) {
        lists.delete(environment);
      }
    });
    return list;
  },

  /** How long a list is reused before it is fetched again, to learn of new listings and renames. */
  TTL_MS: 6 * 60 * 60_000,
};
