import type {Broker, TradingPair, TradingRules} from '@typedtrader/exchange';
import {AdviceExecutor, type AdviceExecutorBroker} from '../trader/AdviceExecutor.js';

/** One executor per instrument, kept, since its trading rules and fees cost two requests to learn. */
export class ExecutorCache {
  readonly #broker: AdviceExecutorBroker & Pick<Broker, 'getFeeRates' | 'getTradingRules'>;
  readonly #known = new Map<string, Promise<{executor: AdviceExecutor; rules: TradingRules}>>();

  constructor(broker: AdviceExecutorBroker & Pick<Broker, 'getFeeRates' | 'getTradingRules'>) {
    this.#broker = broker;
  }

  for(pair: TradingPair): Promise<{executor: AdviceExecutor; rules: TradingRules}> {
    const instrument = pair.asString('/');
    let known = this.#known.get(instrument);
    if (!known) {
      known = Promise.all([this.#broker.getTradingRules(pair), this.#broker.getFeeRates(pair)]).then(
        ([rules, feeRates]) => ({
          executor: new AdviceExecutor({broker: this.#broker, feeRates, pair, tradingRules: rules}),
          rules,
        })
      );
      // A failed lookup is forgotten, so the next route asks again.
      known.catch(() => this.#known.delete(instrument));
      this.#known.set(instrument, known);
    }
    return known;
  }
}
