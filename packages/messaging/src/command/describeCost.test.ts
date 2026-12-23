import {AlpacaBrokerMock, OrderSide, TradingPair} from '@typedtrader/exchange';
import {describe, expect, it} from 'vitest';
import {describeCost} from './describeCost.js';

const pair = new TradingPair('NET', 'USD');
const broker = () =>
  Object.assign(new AlpacaBrokerMock({balances: new Map()}), {
    getCandles: async () => [],
    getRecentCandlesForPairs: async () => new Map(),
  });

describe('describeCost', () => {
  it('tells what an order would be worth and cost', async () => {
    expect(await describeCost(broker(), pair, {limit: '180.5', side: OrderSide.BUY, size: '2'})).toMatch(
      /^Value ~361\.00 USD, fee ~\d+\.\d{2} USD$/
    );
  });

  it('says why there is no estimate instead of failing', async () => {
    expect(await describeCost(broker(), pair, {side: OrderSide.BUY, size: '2'})).toBe(
      'No estimate: No candle has been processed yet'
    );
  });
});
