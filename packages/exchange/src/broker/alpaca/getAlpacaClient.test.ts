import {AlpacaDataAPI, getAlpacaMarketData, TradingPair} from '@typedtrader/market-data';
import {beforeEach, describe, expect, it, vi} from 'vitest';
import {FakeAlpacaSocket as FakeSocket} from '../../fixtures/FakeAlpacaSocket.js';
import {getAlpacaClient} from './getAlpacaClient.js';

const credentials = {apiKey: 'key', apiSecret: 'secret', usePaperTrading: false};
const pair = new TradingPair('AAPL', 'USD');
const start = '2025-12-01T00:00:00.000Z';

describe('getAlpacaClient', {concurrent: false}, () => {
  beforeEach(() => {
    FakeSocket.opened = [];
    FakeSocket.holdLogins = false;
    vi.stubGlobal('WebSocket', FakeSocket);
    vi.spyOn(AlpacaDataAPI.prototype, 'getCryptoBarsLatest').mockResolvedValue({bars: {}});
    vi.spyOn(AlpacaDataAPI.prototype, 'getStockBarsLatest').mockResolvedValue({bars: {}});
    return () => vi.unstubAllGlobals();
  });

  it('leaves other users of an injected feed alone, including during login', async () => {
    FakeSocket.holdLogins = true;
    const feed = getAlpacaMarketData(credentials);
    const broker = getAlpacaClient({...credentials, marketData: feed});
    const cancelled = broker.watchCandles(pair, 60_000, start);
    const active = feed.watchCandles(new TradingPair('MSFT', 'USD'), 60_000, start);
    await vi.waitFor(() => expect(FakeSocket.opened).toHaveLength(1));
    broker.disconnect();
    await expect(cancelled).rejects.toThrow('cancelled');
    const socket = FakeSocket.opened[0]!;
    socket.authorize();
    const topic = await active;
    expect(socket.requests).toEqual([{action: 'subscribe', bars: ['MSFT']}]);
    const brokerTopic = await broker.watchCandles(pair, 60_000, start);
    broker.on(brokerTopic, vi.fn());
    broker.disconnect();
    broker.disconnect();
    expect(broker.listenerCount(brokerTopic)).toBe(0);
    expect(socket.requests.at(-1)).toEqual({action: 'unsubscribe', bars: ['AAPL']});
    expect(socket.closed).toBe(false);
    const heard = vi.fn();
    feed.on(topic, heard);
    socket.bar('MSFT');
    expect(heard).toHaveBeenCalledOnce();
    feed.disconnect();
    expect(socket.closed).toBe(true);
  });

  it('keeps process shutdown under application control', () => {
    const signals = process.listenerCount('SIGINT');
    getAlpacaClient(credentials);
    expect(process.listenerCount('SIGINT')).toBe(signals);
  });
});
