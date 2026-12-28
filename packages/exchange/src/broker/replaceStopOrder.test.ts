import Big from 'big.js';
import {describe, expect, it, vi} from 'vitest';
import {TradingPair} from '@typedtrader/market-data';
import {AmbiguousOrderError} from './AmbiguousOrderError.js';
import {BrokerMock} from './BrokerMock.js';
import {
  type Broker,
  type FeeRate,
  OrderSide,
  OrderType,
  type PendingStopLimitOrder,
  type PendingStopOrder,
  type TradingRules,
} from './Broker.js';

const PAIR = new TradingPair('AAPL', 'USD');

const RESTING_STOP_LIMIT: PendingStopLimitOrder = {
  id: '1',
  pair: PAIR,
  price: '331.52',
  side: OrderSide.SELL,
  size: '6',
  stopPrice: '335.52',
  type: 'STOP_LIMIT',
};

const RESTING_STOP: PendingStopOrder = {
  id: '1',
  pair: PAIR,
  side: OrderSide.SELL,
  size: '6',
  stopPrice: '335.52',
  type: 'STOP',
};

/**
 * Overrides only the three calls {@link Broker.replaceStopOrder} makes, so the cancel-and-replace
 * sequence is observable without simulating a trigger. {@link BrokerMock} refuses stop-limit orders
 * in `placeOrder`, which this never reaches, so it reports them as supported itself.
 */
class StopBroker extends BrokerMock {
  readonly cancelled: string[] = [];

  override get supportsStopLimitOrders(): boolean {
    return true;
  }

  readonly placeStopLimit = vi.fn<Broker['placeStopLimitOrder']>().mockImplementation(async (pair, options) => ({
    id: '2',
    pair,
    price: options.price,
    side: options.side,
    size: options.size,
    stopPrice: options.stopPrice,
    type: 'STOP_LIMIT',
  }));

  readonly placeStop = vi.fn<Broker['placeStopOrder']>().mockImplementation(async (pair, options) => ({
    id: '3',
    pair,
    side: options.side,
    size: options.size,
    stopPrice: options.stopPrice,
    type: 'STOP',
  }));

  constructor() {
    super({balances: new Map()});
  }

  override async cancelOrderById(_pair: TradingPair, orderId: string) {
    this.cancelled.push(orderId);
  }

  override async getFeeRates(): Promise<FeeRate> {
    return {[OrderType.LIMIT]: new Big(0), [OrderType.MARKET]: new Big(0)};
  }

  override getName() {
    return 'StopBroker';
  }

  override getSmallestInterval() {
    return 60_000;
  }

  override async getTradingRules(pair: TradingPair): Promise<TradingRules> {
    return {
      base_increment: '0.0001',
      base_max_size: String(Number.MAX_SAFE_INTEGER),
      base_min_size: '0.0001',
      counter_increment: '0.01',
      counter_min_size: '1',
      pair,
    };
  }

  override placeStopLimitOrder = this.placeStopLimit;

  override placeStopOrder = this.placeStop;
}

describe('Broker.replaceStopOrder', () => {
  it('cancels the resting stop before placing its replacement', async () => {
    const broker = new StopBroker();

    const placed = await broker.replaceStopOrder(PAIR, RESTING_STOP_LIMIT, {price: '319.54', stopPrice: '335.52'});

    expect(broker.cancelled, 'the venue holds no second stop while the replacement is placed').toEqual(['1']);
    expect(placed.price).toBe('319.54');
    expect(placed.stopPrice, 'a trigger left alone is re-placed unchanged, which a ratchet cannot do').toBe('335.52');
  });

  it('keeps the side and size of the order it replaces', async () => {
    const broker = new StopBroker();

    await broker.replaceStopOrder(PAIR, RESTING_STOP_LIMIT, {price: '319.54', stopPrice: '335.52'});

    expect(broker.placeStopLimit, 'a move must not quietly change what is protected').toHaveBeenCalledWith(PAIR, {
      price: '319.54',
      side: OrderSide.SELL,
      size: '6',
      stopPrice: '335.52',
    });
  });

  it('does not place another stop if the replacement may already be working', async () => {
    const broker = new StopBroker();
    const failure = new AmbiguousOrderError({cause: new Error('socket hang up'), operation: 'stop replacement'});
    broker.placeStopLimit.mockRejectedValueOnce(failure);

    await expect(broker.replaceStopOrder(PAIR, RESTING_STOP_LIMIT, {price: '319.54', stopPrice: '340'})).rejects.toBe(
      failure
    );

    expect(broker.placeStopLimit).toHaveBeenCalledTimes(1);
    expect(broker.placeStop).not.toHaveBeenCalled();
  });

  it('puts the original stop back when the replacement fails', async () => {
    const broker = new StopBroker();
    broker.placeStopLimit.mockRejectedValueOnce(new Error('price-too-far'));

    await expect(
      broker.replaceStopOrder(PAIR, RESTING_STOP_LIMIT, {price: '319.54', stopPrice: '340'})
    ).rejects.toThrow('was put back as order "2"');

    expect(
      broker.placeStopLimit,
      'the old stop is already cancelled, so a bare position is worse than no move'
    ).toHaveBeenLastCalledWith(PAIR, {
      price: '331.52',
      side: OrderSide.SELL,
      size: '6',
      stopPrice: '335.52',
    });
  });

  it('says so when the restored stop covers less than the one it replaces', async () => {
    const broker = new StopBroker();
    broker.placeStopLimit
      .mockRejectedValueOnce(new Error('price-too-far'))
      .mockImplementationOnce(async (pair, options) => ({
        id: '2',
        pair,
        price: options.price,
        side: options.side,
        size: '5.9999',
        stopPrice: options.stopPrice,
        type: 'STOP_LIMIT',
      }));

    await expect(
      broker.replaceStopOrder(PAIR, RESTING_STOP_LIMIT, {price: '319.54', stopPrice: '340'}),
      'the caller learns of a failed move from this error and from nowhere else'
    ).rejects.toThrow('It covers 5.9999 rather than 6.');
  });

  it('restores a plain stop as a plain stop rather than promoting it to a limit', async () => {
    const broker = new StopBroker();
    broker.placeStopLimit.mockRejectedValueOnce(new Error('price-too-far'));

    await expect(broker.replaceStopOrder(PAIR, RESTING_STOP, {price: '319.54', stopPrice: '340'})).rejects.toThrow(
      'was put back as order "3"'
    );

    expect(
      broker.placeStop,
      'restoring must return the position to the protection it had, not a different kind'
    ).toHaveBeenCalledWith(PAIR, {side: OrderSide.SELL, size: '6', stopPrice: '335.52'});
  });

  it('reports the failure that caused the restore as the cause', async () => {
    const broker = new StopBroker();
    const failure = new Error('price-too-far');
    broker.placeStopLimit.mockRejectedValueOnce(failure);

    const error = await broker
      .replaceStopOrder(PAIR, RESTING_STOP_LIMIT, {price: '319.54', stopPrice: '340'})
      .catch((thrown: unknown) => thrown);

    expect(error, 'the venue rejection is what a caller has to read to fix the request').toMatchObject({
      cause: failure,
    });
  });
});
