import Big from 'big.js';
import type {Fill} from '../Broker.js';
import type {TradingPair} from '../TradingPair.js';
import type {IbkrTrade} from './api/schema/TradeSchema.js';
import {IbkrBrokerMapper} from './IbkrBrokerMapper.js';

/**
 * What makes one execution distinct from the next, so a re-poll of the same trade is not reported
 * twice.
 *
 * `execution_id` is IBKR's own unique key and is used whenever it is present. It is nullable in
 * the schema, though, and `order_id` is absent on anything not placed through the API, so the
 * fallback has to stand on the rest of the payload. Everything that distinguishes two executions
 * goes into it: a pair of them agreeing on conid, side, size, price, value and timestamp is
 * indistinguishable from a duplicate at this layer anyway.
 *
 * ponytail: a partial fill that IBKR splits into two identical executions in the same millisecond
 * would still collapse into one. Only `execution_id` can tell those apart, so the way out is a
 * feed that reports it, not a cleverer key.
 */
export function toExecutionKey(trade: IbkrTrade): string {
  if (trade.execution_id) {
    return trade.execution_id;
  }

  return JSON.stringify([
    trade.order_id,
    trade.trade_time_r ?? trade.trade_time,
    trade.conid,
    trade.side,
    trade.size,
    trade.price,
    trade.net_amount,
  ]);
}

/**
 * Merges the executions of one order into the single fill a strategy expects: summed size and
 * commission, quantity-weighted average price.
 *
 * The timestamp is the earliest execution's, which is when the order started filling, and is
 * found by comparing the timestamps rather than by taking an end of the array. The two callers
 * hand their executions over in opposite orders — the watcher in whatever order the trades feed
 * returned them, {@link IbkrBroker.getFillByOrderId} newest-first — so a positional answer is one
 * of them reporting the wrong time.
 */
export function mergeFills(fills: Fill[]): Fill | undefined {
  const first = fills[0];
  if (!first) {
    return undefined;
  }

  let size = new Big(0);
  let notional = new Big(0);
  let fee = new Big(0);
  let earliest = first;

  for (const fill of fills) {
    const fillSize = new Big(fill.size);
    size = size.plus(fillSize);
    notional = notional.plus(fillSize.times(fill.price));
    fee = fee.plus(fill.fee);

    if (Date.parse(fill.created_at) < Date.parse(earliest.created_at)) {
      earliest = fill;
    }
  }

  return {
    ...first,
    created_at: earliest.created_at,
    fee: fee.toString(),
    price: size.gt(0) ? notional.div(size).toString() : first.price,
    size: size.toString(),
  };
}

/** One contract's executions, newest first. */
export function toIbkrFills(trades: readonly IbkrTrade[], conid: number, pair: TradingPair, feeAsset: string): Fill[] {
  return trades
    .filter(trade => Number(trade.conid) === conid)
    .map(trade => IbkrBrokerMapper.toFill(trade, pair, feeAsset))
    .filter((fill): fill is Fill => fill !== undefined)
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
}
