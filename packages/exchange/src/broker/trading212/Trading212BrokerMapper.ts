import Big from 'big.js';
import type {TradingPair} from '../TradingPair.js';
import {
  OrderPosition,
  OrderSide,
  type Balance,
  type Fill,
  type Holding,
  type RealisedProfitLoss,
  type TradingRules,
} from '../Broker.js';
import {toOpenOrder, toPendingOrder} from './trading212Orders.js';
import type {Instrument} from './api/schema/InstrumentSchema.js';
import type {EquityPosition, Position} from './api/schema/PositionSchema.js';
import type {HistoryOrder, WalletImpact} from './api/schema/HistoryOrderSchema.js';
import {Trading212OrderStatus} from './api/schema/OrderSchema.js';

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
  static readonly toPendingOrder = toPendingOrder;

  static readonly toOpenOrder = toOpenOrder;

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

  /** Without the shares held in pies: the API sells none of them, so an order counting them is refused. */
  static toBalance(position: Position): Balance {
    return {
      available: new Big(position.quantity).minus(position.pieQuantity).abs().toFixed(),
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
      base_min_rest: '1',
      base_min_size: minQuantity,
      counter_increment: '0.01',
      counter_min_size: '1',
      pair,
    };
  }
}
