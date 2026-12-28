import Big from 'big.js';
import type {TradingPair} from '@typedtrader/market-data';
import {AmbiguousOrderError} from '../AmbiguousOrderError.js';
import {
  OrderPosition,
  OrderSide,
  OrderType,
  type Balance,
  type Fill,
  type Holding,
  type LimitOrderOptions,
  type MarketOrderOptions,
  type OrderOptions,
  type PendingLimitOrder,
  type PendingMarketOrder,
  type PendingOrder,
  type PendingStopLimitOrder,
  type PendingStopOrder,
  type StopLimitOrderOptions,
  type StopOrderOptions,
  type RealisedProfitLoss,
  type TradingRules,
} from '../Broker.js';
import type {Instrument} from './api/schema/InstrumentSchema.js';
import type {EquityPosition, Position} from './api/schema/PositionSchema.js';
import type {HistoryOrder, WalletImpact} from './api/schema/HistoryOrderSchema.js';
import type {Order} from './api/schema/OrderSchema.js';
import {Trading212OrderStatus} from './api/schema/OrderSchema.js';

/** An incomplete acknowledgement still names a real order. A replacement could duplicate it. */
function incompleteOrder(order: Order, field: string) {
  return new AmbiguousOrderError({
    cause: new Error(`Trading212 omitted ${field} from the order response.`),
    operation: `Trading212 order ${order.id} for ${order.ticker}`,
  });
}

/**
 * Trading212 uses vendor tickers like "AAPL_US_EQ" for equities.
 *
 * Convention: `pair.base` is the symbol strategies name the instrument by, which the broker translates
 * to and from the Trading212 ticker (see `Trading212Symbols`); `pair.counter` is the instrument's
 * `currencyCode` (e.g. "USD", "EUR").
 *
 * Trading212 encodes side in the sign of the size field: positive = BUY, negative = SELL.
 * QUANTITY-strategy orders carry the size in `quantity`/`orderedQuantity`/`filledQuantity`;
 * VALUE-strategy orders (placed via the Trading212 app) carry it in `value`/`orderedValue`/`filledValue`.
 */
export class Trading212BrokerMapper {
  static toPendingOrder(order: Order, pair: TradingPair, options: LimitOrderOptions): PendingLimitOrder;
  static toPendingOrder(order: Order, pair: TradingPair, options: MarketOrderOptions): PendingMarketOrder;
  static toPendingOrder(order: Order, pair: TradingPair, options: StopOrderOptions): PendingStopOrder;
  static toPendingOrder(order: Order, pair: TradingPair, options: StopLimitOrderOptions): PendingStopLimitOrder;
  static toPendingOrder(order: Order, pair: TradingPair, options: OrderOptions): PendingOrder {
    /*
     * We only ever place QUANTITY-strategy orders, so `quantity` is always populated on
     * the response. Never fall back to `value` — that's notional, not base quantity, and
     * would corrupt the neutral `PendingOrder.size` (which is interpreted in base units).
     */
    if (order.quantity == null) {
      throw incompleteOrder(order, 'quantity');
    }
    const size = `${Math.abs(order.quantity)}`;
    if (options.type === OrderType.LIMIT) {
      if (order.limitPrice == null) {
        throw incompleteOrder(order, 'limitPrice');
      }
      const limit: PendingLimitOrder = {
        id: `${order.id}`,
        pair,
        price: `${order.limitPrice}`,
        side: options.side,
        size,
        type: OrderType.LIMIT,
      };
      return limit;
    }
    if (options.type === OrderType.STOP || options.type === OrderType.STOP_LIMIT) {
      /*
       * Read back from the response rather than echoed from the request: a venue that rounds the
       * trigger to a tick would otherwise be reported at the price asked for, and the whole point
       * of a protective stop is knowing where it actually sits.
       */
      if (order.stopPrice == null) {
        throw incompleteOrder(order, 'stopPrice');
      }
      if (options.type === OrderType.STOP) {
        const stop: PendingStopOrder = {
          id: `${order.id}`,
          pair,
          side: options.side,
          size,
          stopPrice: `${order.stopPrice}`,
          type: OrderType.STOP,
        };
        return stop;
      }
      if (order.limitPrice == null) {
        throw incompleteOrder(order, 'limitPrice');
      }
      const stopLimit: PendingStopLimitOrder = {
        id: `${order.id}`,
        pair,
        price: `${order.limitPrice}`,
        side: options.side,
        size,
        stopPrice: `${order.stopPrice}`,
        type: OrderType.STOP_LIMIT,
      };
      return stopLimit;
    }
    const market: PendingMarketOrder = {
      id: `${order.id}`,
      pair,
      side: options.side,
      size,
      type: OrderType.MARKET,
    };
    return market;
  }

  static toOpenOrder(order: Order, pair: TradingPair): PendingOrder {
    /*
     * Callers must filter to QUANTITY-strategy orders before reaching this mapper;
     * VALUE-strategy orders store notional in `value`, not base quantity, and there's no
     * neutral representation for them yet. See `Trading212Broker.getOpenOrders`.
     */
    if (order.quantity == null) {
      throw new Error(`Trading212 returned an order without a quantity (id: ${order.id}).`);
    }
    const signedSize = order.quantity;
    const side = signedSize < 0 ? OrderSide.SELL : OrderSide.BUY;
    const size = `${Math.abs(signedSize)}`;

    if (order.type === 'LIMIT') {
      if (order.limitPrice == null) {
        throw new Error(`Trading212 returned a LIMIT order without a limitPrice (id: ${order.id}).`);
      }
      const limit: PendingLimitOrder = {
        id: `${order.id}`,
        pair,
        price: `${order.limitPrice}`,
        side,
        size,
        type: OrderType.LIMIT,
      };
      return limit;
    }

    /*
     * A resting stop reported as a market order would read as an order about to fill at any moment,
     * which is the opposite of what it is, so the trigger is carried through instead of dropped.
     */
    if (order.type === 'STOP' || order.type === 'STOP_LIMIT') {
      if (order.stopPrice == null) {
        throw new Error(`Trading212 returned a ${order.type} order without a stopPrice (id: ${order.id}).`);
      }
      if (order.type === 'STOP') {
        const stop: PendingStopOrder = {
          id: `${order.id}`,
          pair,
          side,
          size,
          stopPrice: `${order.stopPrice}`,
          type: OrderType.STOP,
        };
        return stop;
      }
      if (order.limitPrice == null) {
        throw new Error(`Trading212 returned a STOP_LIMIT order without a limitPrice (id: ${order.id}).`);
      }
      const stopLimit: PendingStopLimitOrder = {
        id: `${order.id}`,
        pair,
        price: `${order.limitPrice}`,
        side,
        size,
        stopPrice: `${order.stopPrice}`,
        type: OrderType.STOP_LIMIT,
      };
      return stopLimit;
    }

    const market: PendingMarketOrder = {
      id: `${order.id}`,
      pair,
      side,
      size,
      type: OrderType.MARKET,
    };
    return market;
  }

  /**
   * Maps a historical order entry (only FILLED entries should be passed in) to a neutral fill.
   *
   * Trading212's history endpoint returns each item as `{order, fill}`. The realised price,
   * timestamp, and fee breakdown live on `fill`/`fill.walletImpact`; `order` carries the side
   * (encoded as the sign of `quantity`) and the status. Trading212 charges 0% commission on
   * equity trades — the non-zero `taxes.quantity` entries are FX-conversion / stamp-duty /
   * PTM-style fees, debited in the **account** currency. Callers must pass the account
   * `currencyCode`; using `pair.counter` (the instrument currency) corrupts P&L for
   * cross-currency accounts.
   */
  static toFilledOrder(item: HistoryOrder, pair: TradingPair, accountCurrency: string): Fill {
    const order = item.order;
    const fill = item.fill;
    if (order.status !== Trading212OrderStatus.FILLED || !fill) {
      throw new Error(`Order ID "${order.id}" is not filled.`);
    }

    const signedQty = fill.quantity ?? order.quantity ?? order.filledQuantity ?? 0;
    const side = signedQty < 0 ? OrderSide.SELL : OrderSide.BUY;
    const fee = (fill.walletImpact?.taxes ?? []).reduce((sum, tax) => sum + Math.abs(tax.quantity ?? 0), 0);

    return {
      created_at: fill.filledAt ?? order.createdAt ?? '',
      fee: `${fee}`,
      feeAsset: accountCurrency,
      order_id: `${order.id}`,
      orderType: order.type ?? undefined,
      pair,
      position: OrderPosition.LONG,
      price: `${fill.price ?? 0}`,
      realised:
        side === OrderSide.SELL ? Trading212BrokerMapper.toRealised(fill.walletImpact, accountCurrency) : undefined,
      side,
      size: `${Math.abs(signedQty)}`,
    };
  }

  /**
   * What a sale realised, in the account's currency, FX included. `netValue` is what the sale paid out,
   * so less the gain it is what the shares had cost.
   */
  static toRealised(
    walletImpact: WalletImpact | null | undefined,
    accountCurrency: string
  ): RealisedProfitLoss | undefined {
    const amount = walletImpact?.realisedProfitLoss;
    if (amount === null || amount === undefined) {
      return undefined;
    }
    const paidOut = walletImpact?.netValue;
    return {
      amount: `${amount}`,
      costBasis: paidOut === null || paidOut === undefined ? undefined : new Big(paidOut).minus(amount).toFixed(),
      currency: walletImpact?.currency ?? accountCurrency,
    };
  }

  /**
   * How much of the instrument's currency one unit of the account currency bought on the fill. Its
   * `fxRate` is quoted either way round: live EUR fills give USD per EUR, while Trading212's own
   * example gives GBP per USD. The fill's value in both currencies tells which.
   */
  static toFxRate(fill: HistoryOrder['fill'], accountCurrency: string): Big | undefined {
    const wallet = fill?.walletImpact;
    if (!fill?.price || !fill.quantity || !wallet?.fxRate || !wallet.netValue || wallet.currency !== accountCurrency) {
      return undefined;
    }
    const implied = new Big(fill.price).times(fill.quantity).abs().div(wallet.netValue).abs();
    const rate = new Big(wallet.fxRate);
    const inverse = new Big(1).div(rate);
    return implied.minus(rate).abs().lte(implied.minus(inverse).abs()) ? rate : inverse;
  }

  static toBalance(position: Position): Balance {
    return {
      available: new Big(position.quantity).abs().toFixed(),
      currency: position.ticker,
      hold: '0',
      position: position.quantity < 0 ? OrderPosition.SHORT : OrderPosition.LONG,
    };
  }

  static toHolding({instrument, quantity, walletImpact}: EquityPosition): Holding {
    return {
      costBasis: walletImpact.totalCost?.toString(),
      currency: walletImpact.currency,
      position: quantity < 0 ? OrderPosition.SHORT : OrderPosition.LONG,
      size: new Big(quantity).abs().toFixed(),
      symbol: instrument.ticker,
      value: walletImpact.currentValue.toString(),
    };
  }

  static toTradingRules(instrument: Instrument, pair: TradingPair): TradingRules {
    /*
     * Trading212's `minTradeQuantity` is the floor *and* the increment for fractional shares.
     * Use the same non-zero fallback for both — falling back to '0' on `base_min_size` would
     * let computed sizes of zero pass the trading session's min-size guard.
     */
    const minQuantity = `${instrument.minTradeQuantity ?? '0.000000001'}`;
    return {
      base_increment: minQuantity,
      base_max_size: `${instrument.maxOpenQuantity ?? Number.MAX_SAFE_INTEGER}`,
      base_min_size: minQuantity,
      counter_increment: '0.01',
      counter_min_size: '1',
      pair,
    };
  }
}
