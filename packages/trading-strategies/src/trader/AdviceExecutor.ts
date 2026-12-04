import Big from 'big.js';
import {OrderSide, OrderType} from '@typedtrader/exchange';
import type {ExchangeAvailableBalance, FeeRate, PendingOrder, TradingPair, TradingRules} from '@typedtrader/exchange';
import {OrderSizeBelowMinimumError} from './OrderSizeBelowMinimumError.js';
import {AllAvailableAmount} from './TradingSessionTypes.js';
import type {OrderAdvice, TradingSessionBroker} from './TradingSessionTypes.js';
import {applyPrecision} from './applyPrecision.js';

export type AdviceExecutorBroker = Pick<
  TradingSessionBroker,
  'placeLimitOrder' | 'placeMarketOrder' | 'placeStopOrder'
>;

export type AdviceExecution = {status: 'PLACED'; order: PendingOrder} | {status: 'SKIPPED'; error: Error};

interface ResolvedOrderSize {
  size: Big;
  sizeInCounter: boolean;
  minimumSize: string;
}

/**
 * The single translation from a strategy's {@link OrderAdvice} to a broker order.
 * `TradingSession` (live) and `BacktestExecutor` (historical) both delegate here, so a
 * backtest sizes, clamps, and validates orders exactly like a live session would —
 * keeping the two paths from silently diverging is this class's entire reason to exist.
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
      const resolved = this.#resolveMarketOrderSize(advice, balances);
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

    const resolved = this.#resolveBaseOrderSize(advice, balances, price);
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
    if (advice.side === OrderSide.SELL) {
      return new Big(0);
    }
    if (advice.type === OrderType.MARKET) {
      const resolved = this.#resolveMarketOrderSize(advice, balances);
      if (resolved.sizeInCounter) {
        return resolved.size;
      }
      if ('expectedPrice' in advice && advice.expectedPrice !== undefined) {
        const cost = resolved.size.mul(advice.expectedPrice);
        return cost.plus(cost.mul(this.#feeRates[OrderType.MARKET]));
      }
      return balances.counter;
    }
    const price = applyPrecision(new Big(advice.price), this.#tradingRules.counter_increment);
    // A price that rounds to nothing is refused when placed; sizing against it would divide by zero.
    if (price.lte(0)) {
      return new Big(0);
    }
    const cost = this.#resolveBaseOrderSize(advice, balances, price).size.mul(price);
    return cost.plus(cost.mul(this.#feeRates[OrderType.LIMIT]));
  }

  async #place(
    advice: OrderAdvice,
    resolved: ResolvedOrderSize,
    placeOrder: () => Promise<PendingOrder>
  ): Promise<AdviceExecution> {
    const belowMinimum = this.#checkMinimumSize(advice, resolved);

    if (belowMinimum) {
      return {error: belowMinimum, status: 'SKIPPED'};
    }

    try {
      return {order: await placeOrder(), status: 'PLACED'};
    } catch (error) {
      return {error: toError(error), status: 'SKIPPED'};
    }
  }

  /** Limit and stop advice are always sized in base currency, which their advice types enforce. */
  #resolveBaseOrderSize(
    advice: Extract<OrderAdvice, {type: 'LIMIT' | 'STOP'}>,
    balances: ExchangeAvailableBalance,
    price: Big
  ): ResolvedOrderSize {
    const {base_increment, base_min_size} = this.#tradingRules;

    let amount: Big;

    if (advice.amount === AllAvailableAmount) {
      if (advice.side === OrderSide.BUY) {
        /*
         * Fees are charged on top of the notional, so spending the full counter balance on
         * the order itself would leave nothing for the fee and get the order rejected.
         */
        const netSpend = balances.counter.div(new Big(1).plus(this.#feeRates[OrderType.LIMIT]));
        amount = netSpend.div(price);
      } else {
        amount = balances.base;
      }
    } else if (advice.side === OrderSide.SELL) {
      // Never offer more than we hold: a sell above the balance is a guaranteed rejection.
      const requested = new Big(advice.amount);
      amount = requested.gt(balances.base) ? balances.base : requested;
    } else {
      amount = new Big(advice.amount);
    }

    return {
      minimumSize: base_min_size,
      size: applyPrecision(amount, base_increment),
      sizeInCounter: false,
    };
  }

  #resolveMarketOrderSize(
    advice: Extract<OrderAdvice, {type: 'MARKET'}>,
    balances: ExchangeAvailableBalance
  ): ResolvedOrderSize {
    const {base_increment, base_min_size, counter_increment, counter_min_size} = this.#tradingRules;

    if (advice.side === OrderSide.BUY && advice.amountIn === 'counter') {
      // Notional buy: the broker converts at the actual fill price, so no price estimate is needed here.
      const requested = advice.amount === AllAvailableAmount ? balances.counter : new Big(advice.amount);
      const amount = requested.gt(balances.counter) ? balances.counter : requested;
      return {
        minimumSize: counter_min_size,
        size: applyPrecision(amount, counter_increment),
        sizeInCounter: true,
      };
    }

    if (advice.side === OrderSide.BUY) {
      // BUY in base: the amount is always explicit (enforced by MarketBuyBaseAdvice).
      return {
        minimumSize: base_min_size,
        size: applyPrecision(new Big(advice.amount), base_increment),
        sizeInCounter: false,
      };
    }

    // SELL
    if (advice.amount === AllAvailableAmount) {
      // "Sell everything" always means the full base holding, even when the advice is denominated in counter.
      return {
        minimumSize: base_min_size,
        size: applyPrecision(balances.base, base_increment),
        sizeInCounter: false,
      };
    }

    if (advice.amountIn === 'counter') {
      // Notional sell: the broker sells however much base is needed to receive this counter amount.
      return {
        minimumSize: counter_min_size,
        size: applyPrecision(new Big(advice.amount), counter_increment),
        sizeInCounter: true,
      };
    }

    const requested = new Big(advice.amount);
    const amount = requested.gt(balances.base) ? balances.base : requested;
    return {
      minimumSize: base_min_size,
      size: applyPrecision(amount, base_increment),
      sizeInCounter: false,
    };
  }

  #checkMinimumSize(advice: OrderAdvice, resolved: ResolvedOrderSize): OrderSizeBelowMinimumError | null {
    if (resolved.size.lt(resolved.minimumSize)) {
      return new OrderSizeBelowMinimumError({
        amountIn: advice.amountIn,
        minimumSize: resolved.minimumSize,
        side: advice.side,
        size: resolved.size.toFixed(),
      });
    }
    return null;
  }
}

function toError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}
