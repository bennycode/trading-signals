import type {TradingPair} from './TradingPair.js';

/**
 * A market-data source answered, and does not know the instrument. An outage or a rate limit is not
 * this error, so a caller can tell "ask somewhere else" from "ask again later".
 */
export class UnknownInstrumentError extends Error {
  constructor(source: string, pair: TradingPair, options?: {cause?: unknown; hint?: string}) {
    const hint = options?.hint ? ` ${options.hint}` : '';
    super(`${source} has no prices for "${pair.asString('/')}".${hint}`, {cause: options?.cause});
    this.name = 'UnknownInstrumentError';
  }
}
