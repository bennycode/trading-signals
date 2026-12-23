import {setTimeout as sleep} from 'node:timers/promises';
import type {Broker, TradingPair} from '@typedtrader/exchange';

export async function waitForOrder(broker: Broker, pair: TradingPair, id: string, timeout: number, poll: number) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const fill = await broker.getFillByOrderId(pair, id);
    if (fill) {
      return {fill, status: 'FILLED'};
    }
    const open = (await broker.getOpenOrders(pair)).some(order => order.id === id);
    if (!open) {
      // Account for a fill arriving between the fill and open-order requests.
      const lateFill = await broker.getFillByOrderId(pair, id);
      if (lateFill) {
        return {fill: lateFill, status: 'FILLED'};
      }
      throw new Error(`Order ${id} is no longer open and has no fill (cancelled or rejected).`);
    }
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      throw new Error(`Order ${id} is still open after ${timeout}ms. The timeout does not cancel it.`);
    }
    await sleep(Math.min(poll, remaining));
  }
}
