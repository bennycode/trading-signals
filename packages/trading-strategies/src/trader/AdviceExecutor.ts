import Big from 'big.js';
import {OrderType} from '@typedtrader/exchange';
import type {
  Broker,
  ExchangeAvailableBalance,
  FeeRate,
  PendingOrder,
  TradingPair,
  TradingRules,
} from '@typedtrader/exchange';
import type {OrderAdvice} from './TradingSessionTypes.js';
import {
  type ResolvedOrderSize,
  checkMinimumSize,
  resolveBaseOrderSize,
  resolveMarketOrderSize,
} from './resolveOrderSize.js';
import {counterNeeded} from './counterNeeded.js';
import {applyPrecision} from './applyPrecision.js';

export type AdviceExecutorBroker = Pick<Broker, 'placeLimitOrder' | 'placeMarketOrder' | 'placeStopOrder'>;

export type AdviceExecution = {status: 'PLACED'; order: PendingOrder} | {status: 'SKIPPED'; error: Error};

/**
 * The single translation from a strategy's {@link OrderAdvice} to a broker order. The
 * `OrderRouter` places every order through it, live and in a backtest alike, so both size,
 * clamp, and validate orders the same way.
 */
export class AdviceExecutor {
  readonly #broker: AdviceExecutorBroker;
  readonly #pair: TradingPair;
  readonly #tradingRules: TradingRules;
  readonly #feeRates: FeeRate;

  constructor(options: {
    broker: AdviceExecutorBroker;
    pair: TradingPair;
    tradingRules: TradingRules;
    feeRates: FeeRate;
  }) {
    this.#broker = options.broker;
    this.#pair = options.pair;
    this.#tradingRules = options.tradingRules;
    this.#feeRates = options.feeRates;
  }

  /**
   * Sizes against the balances it is given rather than reading them, so whoever runs the
   * executor is the only one asking the broker what the account holds. Those balances have to be
   * read after any order of ours was cancelled to make room, since a cancel releases what the
   * order was holding. Placement failures are returned as a `SKIPPED` outcome instead of thrown,
   * so callers always learn about dropped advice — a backtest that silently eats a rejected order
   * reports results a live session would never achieve.
   */
  async execute(
    advice: OrderAdvice,
    balances: ExchangeAvailableBalance,
    naming: {clientOrderId?: string} = {}
  ): Promise<AdviceExecution> {
    if (advice.type === OrderType.MARKET) {
      const resolved = resolveMarketOrderSize(advice, balances, this.#tradingRules);
      return this.#place(advice, resolved, () =>
        this.#broker.placeMarketOrder(this.#pair, {
          ...naming,
          side: advice.side,
          size: resolved.size.toFixed(),
          sizeInCounter: resolved.sizeInCounter,
        })
      );
    }

    const priceSource = advice.type === OrderType.LIMIT ? advice.price : advice.stopPrice;
    const price = applyPrecision(new Big(priceSource), this.#tradingRules.counter_increment);

    if (price.lte(0)) {
      return {
        error: new Error(
          `${advice.type} price "${new Big(priceSource).toFixed()}" rounds to zero and cannot be placed`
        ),
        status: 'SKIPPED',
      };
    }

    const resolved = resolveBaseOrderSize(advice, balances, {
      feeRates: this.#feeRates,
      price,
      tradingRules: this.#tradingRules,
    });
    return this.#place(advice, resolved, () =>
      advice.type === OrderType.LIMIT
        ? this.#broker.placeLimitOrder(this.#pair, {
            ...naming,
            price: price.toFixed(),
            side: advice.side,
            size: resolved.size.toFixed(),
          })
        : this.#broker.placeStopOrder(this.#pair, {
            ...naming,
            side: advice.side,
            size: resolved.size.toFixed(),
            stopPrice: price.toFixed(),
          })
    );
  }

  /**
   * How much of the counter currency the advice would spend if placed against these balances: a buy's
   * size at its price, fee included, or everything spendable for a market buy sized in the base asset,
   * whose price is not known until it fills. A sell spends none.
   */
  counterNeeded(advice: OrderAdvice, balances: ExchangeAvailableBalance): Big {
    return counterNeeded(advice, balances, {feeRates: this.#feeRates, tradingRules: this.#tradingRules});
  }

  async #place(
    advice: OrderAdvice,
    resolved: ResolvedOrderSize,
    placeOrder: () => Promise<PendingOrder>
  ): Promise<AdviceExecution> {
    const belowMinimum = checkMinimumSize(advice, resolved);

    if (belowMinimum) {
      return {error: belowMinimum, status: 'SKIPPED'};
    }

    try {
      return {order: await placeOrder(), status: 'PLACED'};
    } catch (error) {
      return {error: toError(error), status: 'SKIPPED'};
    }
  }
}

function toError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}
