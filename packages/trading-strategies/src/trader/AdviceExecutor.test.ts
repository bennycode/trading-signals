import Big from 'big.js';
import {describe, expect, it, vi} from 'vitest';
import {OrderSide, OrderType, TradingPair} from '@typedtrader/exchange';
import type {FeeRate, TradingRules} from '@typedtrader/exchange';
import {AdviceExecutor} from './AdviceExecutor.js';
import type {AdviceExecution, AdviceExecutorBroker} from './AdviceExecutor.js';
import {OrderSizeBelowMinimumError} from './OrderSizeBelowMinimumError.js';
import {AllAvailableAmount} from './TradingSessionTypes.js';
import type {OrderAdvice, StopOrderAdvice} from './TradingSessionTypes.js';

const pair = new TradingPair('BTC', 'USD');

const tradingRules: TradingRules = {
  base_increment: '0.0001',
  base_max_size: String(Number.MAX_SAFE_INTEGER),
  base_min_size: '0.0001',
  counter_increment: '0.01',
  counter_min_size: '1',
  pair,
};

const feeRates: FeeRate = {
  [OrderType.LIMIT]: new Big(0.0015),
  [OrderType.MARKET]: new Big(0.0025),
};

function createExecutor(options: {baseBalance?: string; counterBalance?: string} = {}) {
  const balances = {
    base: new Big(options.baseBalance ?? '10'),
    counter: new Big(options.counterBalance ?? '5000'),
  };
  const broker = {
    placeLimitOrder: vi.fn<AdviceExecutorBroker['placeLimitOrder']>().mockResolvedValue({
      id: 'limit-1',
      pair,
      price: '100',
      side: OrderSide.BUY,
      size: '1',
      type: OrderType.LIMIT,
    }),
    placeMarketOrder: vi.fn<AdviceExecutorBroker['placeMarketOrder']>().mockResolvedValue({
      id: 'market-1',
      pair,
      side: OrderSide.BUY,
      size: '1',
      type: OrderType.MARKET,
    }),
    placeStopOrder: vi.fn<AdviceExecutorBroker['placeStopOrder']>().mockResolvedValue({
      id: 'stop-1',
      pair,
      side: OrderSide.SELL,
      size: '1',
      stopPrice: '90',
      type: OrderType.STOP,
    }),
  };
  return {balances, broker, executor: new AdviceExecutor({broker, feeRates, pair, tradingRules})};
}

describe('AdviceExecutor', () => {
  it('holds the cost of a market buy of shares at its expected price, fee included, instead of all the cash', () => {
    const {balances, executor} = createExecutor();

    const needed = executor.counterNeeded(
      {amount: '2', amountIn: 'base', expectedPrice: '100', side: OrderSide.BUY, type: OrderType.MARKET},
      balances
    );

    expect(needed.toFixed()).toBe('200.5');
  });

  it('sells the full base holding when a counter-denominated sell requests all available', async () => {
    const {balances, broker, executor} = createExecutor({baseBalance: '10'});
    const advice: OrderAdvice = {
      amount: AllAvailableAmount,
      amountIn: 'counter',
      side: OrderSide.SELL,
      type: OrderType.MARKET,
    };

    const outcome = await executor.execute(advice, balances);

    expect(outcome.status).toBe('PLACED');
    expect(broker.placeMarketOrder).toHaveBeenCalledWith(pair, {
      side: OrderSide.SELL,
      size: '10',
      sizeInCounter: false,
    });
  });

  it('clamps a notional market buy to the available counter balance', async () => {
    const {balances, broker, executor} = createExecutor({counterBalance: '5000'});
    const advice: OrderAdvice = {
      amount: '6000',
      amountIn: 'counter',
      side: OrderSide.BUY,
      type: OrderType.MARKET,
    };

    const outcome = await executor.execute(advice, balances);

    expect(outcome.status).toBe('PLACED');
    expect(broker.placeMarketOrder).toHaveBeenCalledWith(pair, {
      side: OrderSide.BUY,
      size: '5000',
      sizeInCounter: true,
    });
  });

  it('clamps a limit sell to the available base balance', async () => {
    const {balances, broker, executor} = createExecutor({baseBalance: '3'});
    const advice: OrderAdvice = {
      amount: '100',
      amountIn: 'base',
      price: '250',
      side: OrderSide.SELL,
      type: OrderType.LIMIT,
    };

    const outcome = await executor.execute(advice, balances);

    expect(outcome.status).toBe('PLACED');
    expect(broker.placeLimitOrder).toHaveBeenCalledWith(pair, {
      price: '250',
      side: OrderSide.SELL,
      size: '3',
    });
  });

  it('skips with an OrderSizeBelowMinimumError instead of placing a zero-size order', async () => {
    const {balances, broker, executor} = createExecutor({baseBalance: '0'});
    const advice: OrderAdvice = {
      amount: AllAvailableAmount,
      amountIn: 'base',
      side: OrderSide.SELL,
      type: OrderType.MARKET,
    };

    const outcome = await executor.execute(advice, balances);

    assertSkipped(outcome);
    expect(outcome.error).toBeInstanceOf(OrderSizeBelowMinimumError);
    expect(broker.placeMarketOrder).not.toHaveBeenCalled();
    expect(broker.placeLimitOrder).not.toHaveBeenCalled();
  });

  it('reports broker rejections as skips instead of throwing', async () => {
    const {balances, broker, executor} = createExecutor();
    broker.placeMarketOrder.mockRejectedValue(new Error('Insufficient funds'));
    const advice: OrderAdvice = {
      amount: AllAvailableAmount,
      amountIn: 'counter',
      side: OrderSide.BUY,
      type: OrderType.MARKET,
    };

    const outcome = await executor.execute(advice, balances);

    assertSkipped(outcome);
    expect(outcome.error.message).toBe('Insufficient funds');
  });

  it('sizes against the balances it is handed, without asking the broker', async () => {
    const {broker, executor} = createExecutor();
    const advice: OrderAdvice = {
      amount: AllAvailableAmount,
      amountIn: 'base',
      side: OrderSide.SELL,
      type: OrderType.MARKET,
    };

    await executor.execute(advice, {base: new Big('2'), counter: new Big('0')});

    expect(
      broker.placeMarketOrder.mock.calls[0]?.[1].size,
      'whoever runs the executor decides when the account is read, so there is only one reader'
    ).toBe('2');
  });

  describe('stop advice', () => {
    function stopSell(amount: StopOrderAdvice['amount'], stopPrice = '90'): StopOrderAdvice {
      return {amount, amountIn: 'base', side: OrderSide.SELL, stopPrice, type: OrderType.STOP};
    }

    it('places a stop for the whole holding through the broker', async () => {
      const {balances, broker, executor} = createExecutor({baseBalance: '10'});

      const outcome = await executor.execute(stopSell(AllAvailableAmount), balances);

      expect(outcome.status).toBe('PLACED');
      expect(broker.placeStopOrder).toHaveBeenCalledWith(pair, {side: OrderSide.SELL, size: '10', stopPrice: '90'});
    });

    it('never protects more than is held', async () => {
      const {balances, broker, executor} = createExecutor({baseBalance: '4'});

      await executor.execute(stopSell('10'), balances);

      expect(
        broker.placeStopOrder.mock.calls[0]?.[1].size,
        'a stop for more than the holding is rejected by the venue and protects nothing'
      ).toBe('4');
    });

    it('places the trigger as the exchange would hold it', async () => {
      const {balances, broker, executor} = createExecutor({baseBalance: '10'});

      await executor.execute(stopSell(AllAvailableAmount, '90.129'), balances);

      expect(broker.placeStopOrder.mock.calls[0]?.[1].stopPrice, 'rounded down to the counter increment').toBe('90.12');
    });

    it('skips a stop whose trigger rounds to zero rather than placing one that fires at once', async () => {
      const {balances, broker, executor} = createExecutor({baseBalance: '10'});

      const outcome = await executor.execute(stopSell(AllAvailableAmount, '0.000001'), balances);

      expect(outcome.status).toBe('SKIPPED');
      expect(broker.placeStopOrder).not.toHaveBeenCalled();
    });

    it('reports a broker that cannot place stops as skipped advice', async () => {
      const {balances, broker, executor} = createExecutor({baseBalance: '10'});
      broker.placeStopOrder.mockRejectedValue(new Error('STOP orders are not simulated yet.'));

      const outcome = await executor.execute(stopSell(AllAvailableAmount), balances);

      expect(outcome.status, 'a position left unprotected has to be heard about').toBe('SKIPPED');
    });
  });
});

function assertSkipped(outcome: AdviceExecution): asserts outcome is Extract<AdviceExecution, {status: 'SKIPPED'}> {
  expect(outcome.status).toBe('SKIPPED');
}
