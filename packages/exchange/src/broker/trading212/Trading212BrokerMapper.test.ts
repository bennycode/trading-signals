import {describe, expect, it} from 'vitest';
import {TradingPair} from '@typedtrader/market-data';
import {OrderSide, OrderType} from '../Broker.js';
import {Trading212OrderStatus} from './api/schema/OrderSchema.js';
import {Trading212BrokerMapper} from './Trading212BrokerMapper.js';

const NET = new TradingPair('NET', 'USD');

/** A stop on 37.29 NET that fired at 338.10, paying out 4677.82 EUR for shares that had cost 5090.12 EUR. */
const stopSale = (walletImpact: Record<string, unknown>) => ({
  fill: {filledAt: '2026-12-07T15:00:00Z', price: 338.1, quantity: -37.29, walletImpact},
  order: {id: 9, status: Trading212OrderStatus.FILLED, ticker: 'NET_US_EQ', type: 'STOP' as const},
});

describe('Trading212BrokerMapper.toFilledOrder', () => {
  it('says a stop that fired was a stop, and what the sale realised and the shares had cost', () => {
    const fill = Trading212BrokerMapper.toFilledOrder(
      stopSale({currency: 'EUR', netValue: 4677.82, realisedProfitLoss: -412.3}),
      NET,
      'EUR'
    );

    expect(fill.side).toBe(OrderSide.SELL);
    expect(fill.orderType).toBe(OrderType.STOP);
    expect(fill.realised).toEqual({amount: '-412.3', costBasis: '5090.12', currency: 'EUR'});
  });

  it('reports no gain where Trading212 reports none, and no cost where it reports no payout', () => {
    expect(Trading212BrokerMapper.toFilledOrder(stopSale({currency: 'EUR'}), NET, 'EUR').realised).toBeUndefined();
    expect(
      Trading212BrokerMapper.toFilledOrder(stopSale({realisedProfitLoss: 10}), NET, 'EUR').realised,
      'in the account currency where the fill names none'
    ).toEqual({amount: '10', costBasis: undefined, currency: 'EUR'});
  });

  it('reports no gain on a buy, which realises nothing', () => {
    const buy = stopSale({currency: 'EUR', netValue: 100, realisedProfitLoss: 0});
    buy.fill.quantity = 2;

    expect(Trading212BrokerMapper.toFilledOrder(buy, NET, 'EUR').realised).toBeUndefined();
  });
});
