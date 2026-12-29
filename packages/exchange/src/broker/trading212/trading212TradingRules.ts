import type {TradingRules} from '../Broker.js';
import type {TradingPair} from '../TradingPair.js';
import type {Instrument} from './api/schema/InstrumentSchema.js';
import {Trading212BrokerMapper} from './Trading212BrokerMapper.js';

/** Refuses a pair Trading212 does not list, or lists in another currency. */
export function toTradingRulesOf(instrument: Instrument | undefined, pair: TradingPair): TradingRules {
  if (!instrument) {
    throw new Error(`Could not find a Trading212 instrument for "${pair.asString('/')}".`);
  }

  if (instrument.currencyCode !== pair.counter) {
    throw new Error(`Instrument "${pair.base}" is quoted in "${instrument.currencyCode}", not "${pair.counter}".`);
  }

  return Trading212BrokerMapper.toTradingRules(instrument, pair);
}
