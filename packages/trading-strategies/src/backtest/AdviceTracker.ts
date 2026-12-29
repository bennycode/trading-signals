import Big from 'big.js';
import type {Fill} from '@typedtrader/exchange';
import type {CandleStrategy, Decision, DecisionOutcome} from '../account/AccountStrategy.js';
import type {OrderAdvice} from '../trader/TradingSessionTypes.js';
import type {BacktestSkippedAdvice, BacktestTrade} from './BacktestResult.js';

/** Remembers which advice led to which order, so a fill can be reported with the advice behind it. */
export class AdviceTracker {
  /** Map to track which order_id corresponds to which advice */
  readonly #orderAdviceMap = new Map<string, OrderAdvice>();

  /**
   * The strategy as it is, with each of its decisions remembered, so the advice behind every placed
   * order and every refusal can be named in the result.
   */
  track(strategy: CandleStrategy, skipped: BacktestSkippedAdvice[], at: () => string): CandleStrategy {
    let decided: Decision = [];
    const adviceFor = (pair: string, slot: string) =>
      decided.find(entry => entry.pair.asString('/') === pair)?.orders.find(order => order.slot === slot)?.advice;
    return {
      decide: async context => {
        decided = await strategy.decide(context);
        return decided;
      },
      init: async (market, pair) => strategy.init?.(market, pair),
      onFill: async (fill, state) => strategy.onFill?.(fill, state),
      onOutcome: (outcome: DecisionOutcome) => {
        for (const {outcomes, pair} of outcome) {
          for (const result of outcomes) {
            const advice = adviceFor(pair.asString('/'), result.slot);
            if (advice && result.status === 'placed') {
              this.#orderAdviceMap.set(result.order.id, advice);
            }
            if (advice && result.status === 'refused') {
              skipped.push({advice, openTimeInISO: at(), reason: result.reason.message});
            }
          }
        }
        return strategy.onOutcome?.(outcome);
      },
    };
  }

  trade(fill: Fill): BacktestTrade {
    return {
      advice: this.#findAdviceForFill(fill.order_id),
      fee: new Big(fill.fee),
      openTimeInISO: fill.created_at,
      price: new Big(fill.price),
      side: fill.side,
      size: new Big(fill.size),
    };
  }

  #findAdviceForFill(orderId: string): OrderAdvice {
    const advice = this.#orderAdviceMap.get(orderId);
    if (!advice) {
      // Fabricating a fallback advice here would silently corrupt the cycle/win-rate stats
      throw new Error(`No advice recorded for filled order "${orderId}"`);
    }
    return advice;
  }
}
