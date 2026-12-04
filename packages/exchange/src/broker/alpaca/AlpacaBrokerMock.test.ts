import Big from 'big.js';
import {describe, expect, it} from 'vitest';
import type {Candle} from '../Broker.js';
import {OrderSide, OrderType} from '../Broker.js';
import type {MarketDataSource} from '../MarketDataSource.js';
import {TradingPair} from '../TradingPair.js';
import {AlpacaBrokerMock} from './AlpacaBrokerMock.js';

const pair = new TradingPair('BTC', 'USD');

function createCandle(overrides: Partial<Candle> & {open: string; close: string}): Candle {
  const openNum = parseFloat(overrides.open);
  const closeNum = parseFloat(overrides.close);
  return {
    base: 'BTC',
    close: overrides.close,
    counter: 'USD',
    high: overrides.high ?? String(Math.max(openNum, closeNum)),
    low: overrides.low ?? String(Math.min(openNum, closeNum)),
    open: overrides.open,
    openTimeInISO: overrides.openTimeInISO ?? '2025-01-01T00:00:00.000Z',
    openTimeInMillis: overrides.openTimeInMillis ?? 1735689600000,
    sizeInMillis: overrides.sizeInMillis ?? 60000,
    volume: overrides.volume ?? '100',
  };
}

describe('AlpacaBrokerMock', () => {
  describe('getRecentCandles', () => {
    it('serves history from the configured market data', async () => {
      const ONE_MINUTE = 60_000;
      const history = [
        createCandle({close: '100', open: '100', openTimeInMillis: 1735689600000}),
        createCandle({close: '101', open: '100', openTimeInMillis: 1735689600000 + ONE_MINUTE}),
      ];
      const marketData: Pick<MarketDataSource, 'getCandles'> = {getCandles: async () => history};
      const exchange = new AlpacaBrokerMock({balances: new Map(), marketData});
      exchange.setStartTime(new Date(1735689600000 + 10 * ONE_MINUTE).toISOString());

      const result = await exchange.getRecentCandles(pair, 2, ONE_MINUTE);

      expect(result, 'the mock passes its market data on to the base class').toEqual(history);
    });
  });

  it('refuses a client order id the live venue would refuse', async () => {
    const mock = new AlpacaBrokerMock({balances: new Map()});

    await expect(
      mock.placeMarketOrder(new TradingPair('BTC', 'USD'), {
        clientOrderId: 'x'.repeat(129),
        side: OrderSide.BUY,
        size: '1',
        sizeInCounter: false,
      }),
      'a backtest that accepts it would place an order live never could'
    ).rejects.toThrow('longer than the 128 characters');
  });

  it('threads the slippage config through to fills', async () => {
    const exchange = new AlpacaBrokerMock({
      balances: new Map([
        ['BTC', {available: new Big(0), hold: new Big(0)}],
        ['USD', {available: new Big(10000), hold: new Big(0)}],
      ]),
      feeRates: {[OrderType.LIMIT]: new Big(0), [OrderType.MARKET]: new Big(0)},
      slippage: {rate: new Big('0.01')},
    });

    exchange.processCandle(createCandle({close: '100', open: '100'}));

    await exchange.placeMarketOrder(pair, {side: OrderSide.BUY, size: '1', sizeInCounter: false});

    const fills = exchange.processCandle(
      createCandle({close: '110', open: '105', openTimeInISO: '2025-01-01T00:01:00.000Z'})
    );

    expect(fills).toHaveLength(1);
    expect(fills[0]?.price, '105 open + 1% slippage').toBe('106.05');
  });

  it('defaults to no slippage', async () => {
    const exchange = new AlpacaBrokerMock({
      balances: new Map([
        ['BTC', {available: new Big(0), hold: new Big(0)}],
        ['USD', {available: new Big(10000), hold: new Big(0)}],
      ]),
      feeRates: {[OrderType.LIMIT]: new Big(0), [OrderType.MARKET]: new Big(0)},
    });

    exchange.processCandle(createCandle({close: '100', open: '100'}));

    await exchange.placeMarketOrder(pair, {side: OrderSide.BUY, size: '1', sizeInCounter: false});

    const fills = exchange.processCandle(
      createCandle({close: '110', open: '105', openTimeInISO: '2025-01-01T00:01:00.000Z'})
    );

    expect(fills[0]?.price).toBe('105');
  });
});
