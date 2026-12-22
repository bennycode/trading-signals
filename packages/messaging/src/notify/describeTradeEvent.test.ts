import {describe, expect, it} from 'vitest';
import {OrderPosition, OrderSide, OrderType, TradingPair, type Fill} from '@typedtrader/exchange';
import {describeTradeEvent} from './describeTradeEvent.js';

const event = (realised: Fill['realised']) => ({
  accountId: 3,
  accountName: 'live',
  fill: {
    created_at: '2026-12-07T15:00:00Z',
    fee: '0',
    feeAsset: 'EUR',
    order_id: '7',
    orderType: OrderType.STOP,
    pair: new TradingPair('NET', 'USD'),
    position: OrderPosition.LONG,
    price: '338.1',
    realised,
    side: OrderSide.SELL,
    size: '37.29086502',
  },
  kind: 'stopFilled' as const,
  userId: 'telegram:1',
});

describe('describeTradeEvent', () => {
  it('says what sold, at what price, and what it realised in money and percent', () => {
    expect(describeTradeEvent(event({amount: '-412.3', costBasis: '5090.12', currency: 'EUR'}))).toBe(
      '🛑 Stop filled on live: NET, 37.2908 sh at 338.10 USD. Realised −412.30 EUR (−8.1%).'
    );
  });

  it('marks a gain as one', () => {
    expect(describeTradeEvent(event({amount: '120', costBasis: '1000', currency: 'EUR'}))).toMatch(
      /Realised \+120\.00 EUR \(\+12\.0%\)\.$/
    );
  });

  it('leaves out the percentage when the cost is unknown, and the gain when the broker does not report it', () => {
    expect(describeTradeEvent(event({amount: '-5', currency: 'EUR'}))).toMatch(/Realised −5\.00 EUR\.$/);
    expect(describeTradeEvent(event({amount: '-5', costBasis: '0', currency: 'EUR'})), 'no division by zero').toMatch(
      /Realised −5\.00 EUR\.$/
    );
    expect(describeTradeEvent(event(undefined))).toBe('🛑 Stop filled on live: NET, 37.2908 sh at 338.10 USD.');
  });
});
