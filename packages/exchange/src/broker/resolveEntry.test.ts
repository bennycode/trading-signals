import {describe, expect, it} from 'vitest';
import {OrderPosition, OrderSide, type Fill} from './Broker.js';
import {resolveEntry} from './resolveEntry.js';
import {TradingPair} from './TradingPair.js';

const pair = new TradingPair('BTC', 'USD');

async function resolve(charged: Pick<Fill, 'fee' | 'feeAsset'>) {
  const entry = await resolveEntry(pair, {orderId: '1'}, OrderSide.BUY, async () => ({
    ...charged,
    created_at: '2026-12-22T21:40:03.577Z',
    order_id: '1',
    pair,
    position: OrderPosition.LONG,
    price: '50000',
    side: OrderSide.BUY,
    size: '1',
  }));
  return {fee: entry.fee.toFixed(), size: entry.size.toFixed()};
}

describe('resolveEntry', () => {
  it('values a fee taken in units, and leaves those units out of the position', async () => {
    expect(await resolve({fee: '0.0025', feeAsset: 'BTC'}), 'so price * size + fee is the cash that was paid').toEqual({
      fee: '125',
      size: '0.9975',
    });
  });

  it('takes a fee paid in cash as it is', async () => {
    expect(await resolve({fee: '125', feeAsset: 'USD'})).toEqual({fee: '125', size: '1'});
  });
});
