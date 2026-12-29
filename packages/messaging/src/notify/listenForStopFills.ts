import {OrderSide, OrderType, type Broker, type Fill} from '@typedtrader/exchange';
import type {AccountAttributes} from '../database/models/Account.js';
import {logger} from '../logger.js';

/** What the reporter needs of a broker: its fills, and the errors of watching them. */
export type FillBroker = Pick<Broker, 'unwatchOrders' | 'watchOrders'> & {
  off(event: string, listener: Parameters<Broker['off']>[1]): unknown;
  on(event: string, listener: Parameters<Broker['on']>[1]): unknown;
};

const isStopSale = (fill: Fill) =>
  fill.side === OrderSide.SELL && (fill.orderType === OrderType.STOP || fill.orderType === OrderType.STOP_LIMIT);

export function listenForStopFills(
  account: AccountAttributes,
  {broker, onStopFill, topic}: {broker: FillBroker; onStopFill: (fill: Fill) => Promise<void>; topic: string}
): () => void {
  const heard = (fill: Fill) => {
    if (isStopSale(fill)) {
      onStopFill(fill).catch((error: unknown) =>
        logger.error({accountId: account.id, err: error}, 'Reporting a stop fill failed')
      );
    }
  };
  // A poll that failed is retried by the broker; heard here, it does not end the process.
  const failed = (error: unknown) => logger.warn({accountId: account.id, err: error}, 'Watching fills failed');
  broker.on(topic, heard);
  broker.on('error', failed);
  return () => {
    broker.unwatchOrders(topic);
    broker.off(topic, heard);
    broker.off('error', failed);
  };
}
