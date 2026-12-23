import Big from 'big.js';
import {describe, expect, it, vi} from 'vitest';
import {AlpacaBrokerMock} from '../broker/alpaca/AlpacaBrokerMock.js';
import {OrderSide} from '../broker/Broker.js';
import {TradingPair} from '../broker/TradingPair.js';
import {BrokerActionSchema, type BrokerActionJSON} from './BrokerAction.js';
import {runBrokerAction} from './runBrokerAction.js';

const net = new TradingPair('NET', 'USD');
const candle = {
  base: 'NET',
  close: '200',
  counter: 'USD',
  high: '200',
  low: '200',
  open: '200',
  openTimeInISO: '2026-12-23T15:00:00.000Z',
  openTimeInMillis: 1_798_038_000_000,
  sizeInMillis: 60_000,
  volume: '1',
};

function setup() {
  const broker = Object.assign(new AlpacaBrokerMock({balances: new Map()}), {
    getCandles: async () => [candle],
    getRecentCandlesForPairs: async () => new Map(),
  });
  vi.spyOn(broker, 'getLatestCandle').mockResolvedValue(candle);
  const calls = {
    cancel: vi.spyOn(broker, 'cancelOrderById').mockResolvedValue(),
    limit: vi.spyOn(broker, 'placeLimitOrder').mockRejectedValue(new Error('limit order')),
    listOpenOrders: vi.spyOn(broker, 'listOpenOrders').mockResolvedValue([]),
    market: vi.spyOn(broker, 'placeMarketOrder').mockRejectedValue(new Error('market order')),
    openOrders: vi.spyOn(broker, 'getOpenOrders').mockResolvedValue([]),
    recent: vi.spyOn(broker, 'getRecentCandles').mockResolvedValue([candle]),
  };
  const run = (json: BrokerActionJSON) => runBrokerAction(broker, BrokerActionSchema.parse(json));
  return {broker, calls, run};
}

describe('runBrokerAction', {concurrent: false}, () => {
  it('reads the pair and the interval of a request for candles', async () => {
    const {calls, run} = setup();
    await run({action: 'candles', count: 3, interval: '1h', pair: 'NET/USD'});
    expect(calls.recent).toHaveBeenCalledWith(net, 3, 3_600_000);

    await run({action: 'candles', pair: 'NET/USD'});
    expect(calls.recent).toHaveBeenLastCalledWith(net, 10, 60_000);
  });

  it('quotes the latest price', async () => {
    const {run} = setup();
    expect(await run({action: 'quote', pair: 'NET/USD'})).toEqual({
      base: 'NET',
      counter: 'USD',
      price: '200',
      time: candle.openTimeInISO,
    });
  });

  it('lists the balances and holdings of the account', async () => {
    const {broker, run} = setup();
    vi.spyOn(broker, 'listBalances').mockResolvedValue([]);
    vi.spyOn(broker, 'listHoldings').mockRejectedValue(new Error('holdings'));

    expect(await run({action: 'balances'})).toEqual([]);
    await expect(run({action: 'holdings'})).rejects.toThrow('holdings');
  });

  it('lists the orders of a pair, or of the whole account without one', async () => {
    const {calls, run} = setup();
    await run({action: 'orders', pair: 'NET/USD'});
    expect(calls.openOrders).toHaveBeenCalledWith(net);
    expect(calls.listOpenOrders).not.toHaveBeenCalled();

    await run({action: 'orders'});
    expect(calls.listOpenOrders).toHaveBeenCalledOnce();
  });

  it('places a limit order when it names a price, else a market order', async () => {
    const {calls, run} = setup();
    const order = {action: 'order.place', pair: 'NET/USD', side: OrderSide.BUY, size: '2'} as const;

    await expect(run({...order, limit: '180'})).rejects.toThrow('limit order');
    expect(calls.limit).toHaveBeenCalledWith(net, {price: '180', side: 'BUY', size: '2'});
    await expect(run(order)).rejects.toThrow('market order');
    expect(calls.market).toHaveBeenCalledWith(net, {side: 'BUY', size: '2', sizeInCounter: false});
  });

  it('previews an order without placing it', async () => {
    const {broker, calls, run} = setup();
    const estimateFee = vi.spyOn(broker, 'estimateFee');

    expect(
      await run({action: 'order.place', dryRun: true, pair: 'NET/USD', side: OrderSide.BUY, size: '2'})
    ).toMatchObject({dryRun: true, estimatedNotional: new Big(400)});
    expect(estimateFee, 'a broker that bills per share has to know how many').toHaveBeenCalledWith(
      net,
      'MARKET',
      new Big(400),
      {price: new Big(200), size: new Big(2)}
    );
    expect(calls.market).not.toHaveBeenCalled();
  });

  it('cancels one order', async () => {
    const {calls, run} = setup();
    expect(await run({action: 'order.cancel', orderId: '7', pair: 'NET/USD'})).toEqual({cancelled: ['7']});
    expect(calls.cancel).toHaveBeenCalledWith(net, '7');
  });
});

describe('BrokerActionSchema', () => {
  const order = {action: 'order.place', pair: 'NET/USD', side: 'BUY', size: '1'};

  it.each([
    ['a misspelled dryRun, which would place the order', {...order, dryrun: true}],
    ['a size that is not positive', {...order, size: '0.0'}],
    ['a negative size', {...order, size: '-1'}],
    ['a size as a number, which can lose digits', {...order, size: 1}],
    ['a limit of zero', {...order, limit: '0'}],
    ['an unknown side', {...order, side: 'HOLD'}],
    ['a pair without a currency', {...order, pair: 'NET'}],
    ['a pair with a third part', {...order, pair: 'NET/USD/EUR'}],
    ['an unknown action', {...order, action: 'order.double'}],
    ['an interval that is no duration', {action: 'candles', interval: 'soon', pair: 'NET/USD'}],
  ])('refuses %s', (_what, json) => {
    expect(BrokerActionSchema.safeParse(json).success).toBe(false);
  });
});
