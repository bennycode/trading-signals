import Big from 'big.js';
import type {ClientOrderState} from '../Broker.js';
import type {TradingPair} from '../TradingPair.js';
import {AlpacaBrokerMapper} from './AlpacaBrokerMapper.js';
import type {AlpacaAPI} from './api/AlpacaAPI.js';
import {AlpacaOrderStatus} from './api/schema/OrderSchema.js';

/** Statuses after which an order can neither fill nor be cancelled any further. */
const FINISHED = new Set<string>([
  AlpacaOrderStatus.CANCELED,
  AlpacaOrderStatus.EXPIRED,
  AlpacaOrderStatus.FILLED,
  AlpacaOrderStatus.REJECTED,
  AlpacaOrderStatus.REPLACED,
]);

export async function findAlpacaOrder(
  api: AlpacaAPI,
  pair: TradingPair,
  clientOrderId: string
): Promise<ClientOrderState | undefined> {
  const order = await api.getOrderByClientOrderId(clientOrderId);
  if (!order) {
    return undefined;
  }
  // Alpaca looks client ids up account-wide, so the order found can be another instrument's.
  const traded = AlpacaBrokerMapper.symbolToPair(order.symbol, order.asset_class);
  if (traded.asString('/') !== pair.asString('/')) {
    throw new Error(
      `Client order id "${clientOrderId}" belongs to an order for ${traded.asString('/')}, not ${pair.asString('/')}.`
    );
  }
  // A fully filled order can still be settling (`calculated`), but nothing more will fill.
  const fullyFilled = order.qty !== null && new Big(order.filled_qty).gte(order.qty);
  return FINISHED.has(order.status) || fullyFilled
    ? {filledSize: order.filled_qty, kind: 'closed', orderId: order.id}
    : {filledSize: order.filled_qty, kind: 'open', order: AlpacaBrokerMapper.toOpenOrder(order, pair)};
}
