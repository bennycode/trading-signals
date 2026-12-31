import Big from 'big.js';
import {describe, expect, it} from 'vitest';
import {AlpacaBroker, OrderSide, OrderType, TradingPair} from '@typedtrader/exchange';
import type {PendingOrder} from '@typedtrader/exchange';
import {sameOrder} from './sameOrder.js';
import {AllAvailableAmount} from './TradingSessionTypes.js';
import type {LimitOrderAdvice, OrderAdvice, StopOrderAdvice} from './TradingSessionTypes.js';

const pair = new TradingPair('BTC', 'USDT');

/** Whole cents and whole hundredths of a coin, so rounding is visible in the numbers. */
const rules = {
  ...AlpacaBroker.DEFAULT_FRACTIONAL_TRADING_RULES,
  base_increment: '0.01',
  counter_increment: '0.01',
  pair,
};

function restingSell(size: string, price = '253.00'): PendingOrder {
  return {id: 'order-1', pair, price, side: OrderSide.SELL, size, type: OrderType.LIMIT};
}

function limitSell(amount: LimitOrderAdvice['amount'], price = '253'): LimitOrderAdvice {
  return {amount, amountIn: 'base', price: new Big(price), side: OrderSide.SELL, type: OrderType.LIMIT};
}

const context = (ownedBase: string) => ({ownedBase: new Big(ownedBase), rules});

describe('sameOrder', () => {
  it('recognises the order a rule is asking for again', () => {
    expect(sameOrder(limitSell('1'), restingSell('1'), context('1'))).toBe(true);
  });

  it('compares the price as the exchange rounded it, not as the rule wrote it', () => {
    expect(
      sameOrder(limitSell('1', '253.129'), restingSell('1', '253.12'), context('1')),
      'the rule asked for a price no exchange accepts, and this is what it became'
    ).toBe(true);
  });

  it('compares the size as the exchange rounded it', () => {
    expect(sameOrder(limitSell('1.009'), restingSell('1'), context('1.009'))).toBe(true);
  });

  it('is a different order at a different price', () => {
    expect(sameOrder(limitSell('1', '260'), restingSell('1'), context('1'))).toBe(false);
  });

  it('is a different order on the other side', () => {
    const buy = {...limitSell('1'), side: OrderSide.BUY};

    expect(sameOrder(buy, restingSell('1'), context('1'))).toBe(false);
  });

  it('is a different order as a market order', () => {
    const atMarket: OrderAdvice = {amount: '1', amountIn: 'base', side: OrderSide.SELL, type: OrderType.MARKET};

    expect(sameOrder(atMarket, restingSell('1'), context('1')), 'a market order names no price at all').toBe(false);
  });

  it('is a different order when the same number means a different currency', () => {
    const inCounter: OrderAdvice = {
      amount: '1',
      amountIn: 'counter',
      side: OrderSide.SELL,
      type: OrderType.MARKET,
    };
    const marketSell: PendingOrder = {id: 'order-2', pair, side: OrderSide.SELL, size: '1', type: OrderType.MARKET};

    expect(sameOrder(inCounter, marketSell, context('1')), 'one is a quantity, the other is an amount of cash').toBe(
      false
    );
  });

  it('is the same order when a sell for more than is held became an order for the holding', () => {
    expect(
      sameOrder(limitSell('10'), restingSell('5'), context('5')),
      'a sell is never offered above the holding, so this is what the rule asking for 10 placed'
    ).toBe(true);
  });

  it('is a different order when the holding it was capped to has changed', () => {
    expect(sameOrder(limitSell('10'), restingSell('5'), context('7'))).toBe(false);
  });

  describe('selling everything', () => {
    it('is the same order while the position is still the quantity resting', () => {
      expect(sameOrder(limitSell(AllAvailableAmount), restingSell('1'), context('1'))).toBe(true);
    });

    it('is a different order once the position has grown', () => {
      expect(
        sameOrder(limitSell(AllAvailableAmount), restingSell('1'), context('1.5')),
        'selling everything now means more than the order on the book offers'
      ).toBe(false);
    });

    it('is a different order once the position has shrunk', () => {
      expect(sameOrder(limitSell(AllAvailableAmount), restingSell('1'), context('0.5'))).toBe(false);
    });
  });

  describe('buying with everything', () => {
    const buyAll: OrderAdvice = {
      amount: AllAvailableAmount,
      amountIn: 'base',
      price: new Big('100'),
      side: OrderSide.BUY,
      type: OrderType.LIMIT,
    };
    const restingBuy: PendingOrder = {
      id: 'order-3',
      pair,
      price: '100.00',
      side: OrderSide.BUY,
      size: '5',
      type: OrderType.LIMIT,
    };

    it('is the same order at the same price, whatever the position is', () => {
      expect(
        sameOrder(buyAll, restingBuy, context('0')),
        'the cash it would spend is already held by the order resting on the book'
      ).toBe(true);
    });

    it('is a different order at a different price', () => {
      expect(sameOrder({...buyAll, price: new Big('90')}, restingBuy, context('0'))).toBe(false);
    });
  });
  describe('stops', () => {
    function restingStop(size: string, stopPrice = '240.00'): PendingOrder {
      return {id: 'stop-1', pair, side: OrderSide.SELL, size, stopPrice, type: OrderType.STOP};
    }

    function stopSell(stopPrice: string): StopOrderAdvice {
      return {amount: AllAvailableAmount, amountIn: 'base', side: OrderSide.SELL, stopPrice, type: OrderType.STOP};
    }

    it('recognises the stop already protecting the holding', () => {
      expect(
        sameOrder(stopSell('240'), restingStop('1'), context('1')),
        'a floor re-advised every candle must not be cancelled and re-sent every candle'
      ).toBe(true);
    });

    it.each([
      ['318.63224119', true, 'one share and the decimals an order cannot carry stay behind'],
      ['318.6322', false, 'without a sliver the venue takes the whole position, so exactly one share was added'],
      ['319.13224119', false, 'half a share was added'],
      ['319.63224119', false, 'a share was added'],
      ['317.63224119', false, 'the venue never leaves less than one share'],
    ])('knows whether a stop for 317.6322 shares guards all it can of %s', (owned, same, why) => {
      const keepsOne = {
        ownedBase: new Big(owned),
        rules: {...rules, base_increment: '0.000000001', base_min_rest: '1'},
      };

      expect(sameOrder(stopSell('240'), restingStop('317.6322'), keepsOne), why).toBe(same);
    });

    it('is a different stop at a different trigger', () => {
      expect(sameOrder(stopSell('250'), restingStop('1'), context('1')), 'a raised floor replaces the old one').toBe(
        false
      );
    });

    it('is a different order from a limit sell at the same price', () => {
      expect(sameOrder(stopSell('253'), restingSell('1'), context('1'))).toBe(false);
    });
  });
});
