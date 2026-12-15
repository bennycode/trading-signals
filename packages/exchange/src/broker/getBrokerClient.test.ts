import {describe, expect, expectTypeOf, it} from 'vitest';
import {getBrokerClient, getExecutionClient} from './getBrokerClient.js';
import {IbkrBroker} from './ibkr/IbkrBroker.js';
import {Trading212Execution} from './trading212/Trading212Broker.js';
import type {Broker} from './Broker.js';
import {AlpacaMarketData} from './alpaca/AlpacaMarketData.js';

describe('Trading212 capabilities', () => {
  const account = {apiKey: 'key', apiSecret: 'secret', exchangeId: Trading212Execution.NAME, isPaper: true};

  it('constructs an execution client without any candle methods', () => {
    const broker = getExecutionClient(account);
    expectTypeOf(broker).toEqualTypeOf<Broker>();
    expect(broker).toBeInstanceOf(Trading212Execution);
    expect(broker).not.toHaveProperty('getLatestCandle');
    expect(broker).not.toHaveProperty('watchCandles');
    broker.disconnect();
  });

  it('requires an external source when a strategy requests both execution and candles', () => {
    expect(() => getBrokerClient(account)).toThrow('options.marketData');
    const marketData = new AlpacaMarketData({apiKey: 'feed', apiSecret: 'secret', usePaperTrading: true});
    const client = getBrokerClient(account, {marketData});
    expect(client).toBeInstanceOf(Trading212Execution);
    expect(client.watchCandles).toBeTypeOf('function');
    client.disconnect();
  });
});

/**
 * IBKR has no API keys, so the credential pair carries the Pro username and password instead.
 * Supplying them is what lets the broker start its own gateway, and `gatewayState` reports
 * whether it holds a gateway to launch — which it only does once both arrived.
 */
describe('getBrokerClient', () => {
  it('hands IBKR the credentials as the username and password that run its gateway', () => {
    const broker = getBrokerClient({
      apiKey: 'ibkr-username',
      apiSecret: 'ibkr-password',
      exchangeId: IbkrBroker.NAME,
      isPaper: false,
    });

    expect(
      broker instanceof IbkrBroker && broker.gatewayState,
      'without them the broker can only reach a gateway somebody else logged in'
    ).toBeDefined();
  });

  it('leaves IBKR pointed at an already-running gateway when no credentials are stored', () => {
    const broker = getBrokerClient({
      apiKey: '',
      apiSecret: '',
      exchangeId: IbkrBroker.NAME,
      isPaper: false,
    });

    expect(
      broker instanceof IbkrBroker && broker.gatewayState,
      'an empty pair means the gateway is somebody else’s to run, so there is no launch to report'
    ).toBeUndefined();
  });

  it('accepts a paper IBKR account, which it reaches through the paper username', () => {
    const broker = getBrokerClient({
      apiKey: 'ibkr-paper-username',
      apiSecret: 'ibkr-paper-password',
      exchangeId: IbkrBroker.NAME,
      isPaper: true,
    });

    expect(
      broker instanceof IbkrBroker,
      'IBKR paper trading is a separate login rather than a separate endpoint, so the stored pair is all that is needed'
    ).toBe(true);
  });
});
