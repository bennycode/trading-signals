import type {Bar} from './api/schema/BarSchema.js';
import {type Order, AlpacaOrderStatus, AlpacaOrderType, AlpacaAssetClass} from './api/schema/OrderSchema.js';
import {ms} from 'ms';
import {TradingPair} from '../TradingPair.js';
import Big from 'big.js';
import type {Balance, Candle, Fill, Holding, OrderOptions} from '../Broker.js';
import {PositionSide, type Position} from './api/schema/PositionSchema.js';
import type {AlpacaAPI} from './api/AlpacaAPI.js';
import {OrderPosition, OrderSide, OrderType} from '../Broker.js';
import {alpacaCryptoFee} from './alpacaCryptoFee.js';
import {toOpenOrder, toPendingOrder} from './alpacaOrders.js';

/**
 * The one place the neutral order vocabulary meets Alpaca's, so a new order type cannot be
 * half-translated: leaving an entry out is a compile error rather than an order quietly placed as a
 * market order.
 */
const ALPACA_ORDER_TYPES = {
  [OrderType.LIMIT]: 'limit',
  [OrderType.MARKET]: 'market',
  [OrderType.STOP]: 'stop',
  [OrderType.STOP_LIMIT]: 'stop_limit',
} as const satisfies Record<OrderType, string>;

export class AlpacaBrokerMapper {
  static mapInterval(intervalInMillis: number) {
    if (intervalInMillis < ms('1m')) {
      throw new Error(`Timeframes below 1 minute are not supported.`);
    }

    if (intervalInMillis > ms('1d')) {
      throw new Error(`Timeframes above 1 day are not supported.`);
    }

    return ms(intervalInMillis).replace('m', 'Min').replace('h', 'Hour').replace('d', 'Day');
  }

  static toCandle(candle: Bar, pair: TradingPair, sizeInMillis: number): Candle {
    // Converting "RFC 3339" time to "ISO 8601 UTC" time
    const date = new Date(candle.t);
    return {
      base: pair.base,
      close: candle.c + '',
      counter: pair.counter,
      high: candle.h + '',
      low: candle.l + '',
      open: candle.o + '',
      openTimeInISO: date.toISOString(),
      openTimeInMillis: date.getTime(),
      sizeInMillis: sizeInMillis,
      volume: candle.v + '',
    };
  }

  static readonly toPendingOrder = toPendingOrder;

  /**
   * Converts an Alpaca symbol and asset class back into a TradingPair.
   * Crypto symbols use "/" delimiter (e.g., "BTC/USD"), stocks are just the ticker (e.g., "AAPL").
   */
  static symbolToPair(symbol: string, assetClass: AlpacaAssetClass): TradingPair {
    if (assetClass === 'crypto') {
      return TradingPair.fromString(symbol, '/');
    }
    return new TradingPair(symbol, 'USD');
  }

  static readonly toOpenOrder = toOpenOrder;

  static toFilledOrder(order: Order, pair: TradingPair): Fill {
    if (order.status !== AlpacaOrderStatus.FILLED) {
      throw new Error(`Order ID "${order.id}" is not filled.`);
    }

    // A trailing stop is a stop that moved: placed by hand on Alpaca, its fill still reads as a stop's.
    const orderType =
      order.type === AlpacaOrderType.TRAILING_STOP
        ? OrderType.STOP
        : Object.values(OrderType).find(type => ALPACA_ORDER_TYPES[type] === order.type);
    const executed = {
      price: `${order.filled_avg_price}`,
      side: order.side === 'buy' ? OrderSide.BUY : OrderSide.SELL,
      size: `${order.filled_qty}`,
    };
    const charged =
      order.asset_class === AlpacaAssetClass.CRYPTO
        ? alpacaCryptoFee(pair, executed, orderType ?? OrderType.MARKET)
        : {fee: '0', feeAsset: pair.counter};

    return {
      ...executed,
      ...charged,
      created_at: `${order.created_at}`,
      order_id: `${order.id}`,
      orderType,
      pair,
      /** @see https://forum.alpaca.markets/t/13480 */
      position: OrderPosition.LONG,
    };
  }

  /**
   * Note: The quantity of a position is negative (i.e. -100) if it is a SHORT position.
   */
  static toBalance(position: Position): Balance {
    // A USDT/USD symbol is returned as "USDTUSD" on Alpaca, so we have to adjust this
    const needsTrimming = position.asset_class === 'crypto' && position.symbol.endsWith('USD');
    const currency = needsTrimming ? position.symbol.replace(/USD$/, '') : position.symbol;

    if (position.side !== PositionSide.LONG && position.side !== PositionSide.SHORT) {
      throw new Error(`Unknown position side "${position.side}" for symbol "${position.symbol}"`);
    }

    return {
      // We are using absolute values here to have positive quantity for SHORT positions
      available: new Big(position.qty).abs().toFixed(),
      currency,
      hold: '0',
      position: position.side === PositionSide.LONG ? OrderPosition.LONG : OrderPosition.SHORT,
    };
  }

  static toHolding(position: Position): Holding {
    const {available, currency, position: side} = AlpacaBrokerMapper.toBalance(position);
    return {
      costBasis: position.cost_basis,
      // Alpaca trades nothing but US listings and crypto pairs, and values both in dollars.
      currency: 'USD',
      position: side,
      size: available,
      symbol: currency,
      value: position.market_value,
    };
  }

  static toOrderRequest(
    options: OrderOptions,
    symbol: string,
    isCrypto: boolean,
    clientOrderId: string
  ): Parameters<AlpacaAPI['postOrder']>[0] {
    /*
     * Crypto orders cannot use 'day' and must be placed with 'gtc' (error code: 42210000)
     * Stock fractional and notional orders must use 'day' (error code: 42210000), whole share orders can use 'gtc'
     * @see https://docs.alpaca.markets/docs/fractional-trading
     */
    const isFractional = options.sizeInCounter || options.size.includes('.');
    const time_in_force = isCrypto || !isFractional ? 'gtc' : 'day';
    const carriesLimit = options.type === OrderType.LIMIT || options.type === OrderType.STOP_LIMIT;
    const carriesTrigger = options.type === OrderType.STOP || options.type === OrderType.STOP_LIMIT;

    return {
      client_order_id: clientOrderId,
      side: options.side === OrderSide.BUY ? 'buy' : 'sell',
      symbol,
      time_in_force,
      type: ALPACA_ORDER_TYPES[options.type],
      ...(options.sizeInCounter ? {notional: options.size} : {qty: options.size}),
      ...(carriesLimit && 'price' in options ? {limit_price: options.price} : {}),
      ...(carriesTrigger && 'stopPrice' in options ? {stop_price: options.stopPrice} : {}),
      // @see https://docs.alpaca.markets/docs/orders-at-alpaca#submitting-an-extended-hours-eligible-order
      ...(options.type === OrderType.LIMIT && time_in_force === 'day' ? {extended_hours: true} : {}),
    };
  }
}
