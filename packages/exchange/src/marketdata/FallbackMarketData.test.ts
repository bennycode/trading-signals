import {describe, expect, it, vi} from 'vitest';
import type {Candle} from '../broker/Broker.js';
import {MarketDataSource} from '../broker/MarketDataSource.js';
import {TradingPair} from '../broker/TradingPair.js';
import {UnknownInstrumentError} from '../broker/UnknownInstrumentError.js';
import {FallbackMarketData} from './FallbackMarketData.js';

const ONE_DAY = 86_400_000;
const US_STOCK = new TradingPair('NET', 'USD');
const XETRA_FUND = new TradingPair('EUNL.XETRA', 'EUR');
const NOWHERE = new TradingPair('NOPE', 'USD');

/** Prices the pairs it is given, and closes every candle at its own name so a test sees who answered. */
class FakeSource extends MarketDataSource {
  readonly #name: string;
  readonly #pairs: readonly TradingPair[];
  outage: Error | undefined;
  readonly probe = vi.fn<(pair: TradingPair) => void>();
  readonly unwatchCandles = vi.fn<(topicId: string) => void>();
  readonly disconnect = vi.fn<() => void>();

  constructor(name: string, pairs: readonly TradingPair[]) {
    super();
    this.#name = name;
    this.#pairs = pairs;
  }

  async getCandles(pair: TradingPair) {
    return this.getNewestCandles(pair);
  }

  protected override async getNewestCandles(pair: TradingPair): Promise<Candle[]> {
    this.probe(pair);
    if (this.outage) {
      throw this.outage;
    }
    if (!this.#pairs.some(known => known.isEqual(pair))) {
      throw new UnknownInstrumentError(this.#name, pair);
    }
    const openTimeInMillis = Date.UTC(2026, 0, 2);
    return [
      {
        base: pair.base,
        close: this.#name,
        counter: pair.counter,
        high: '1',
        low: '1',
        open: '1',
        openTimeInISO: new Date(openTimeInMillis).toISOString(),
        openTimeInMillis,
        sizeInMillis: ONE_DAY,
        volume: '1',
      },
    ];
  }

  async watchCandles(pair: TradingPair) {
    return `${this.#name}:${pair.base}`;
  }
}

function setup() {
  const first = new FakeSource('first', [US_STOCK]);
  const second = new FakeSource('second', [US_STOCK, XETRA_FUND]);
  return {first, second, source: new FallbackMarketData(first, second)};
}

describe('FallbackMarketData', () => {
  it('asks the first source that knows the instrument', async () => {
    const {second, source} = setup();

    expect((await source.getLatestCandle(US_STOCK, ONE_DAY)).close).toBe('first');
    expect(second.probe, 'a request to the next source would cost quota for nothing').not.toHaveBeenCalled();
    expect((await source.getLatestCandle(XETRA_FUND, ONE_DAY)).close).toBe('second');
  });

  it('serves a time window from the same source', async () => {
    const {source} = setup();
    const window = {intervalInMillis: ONE_DAY, startTimeFirstCandle: '2026-01-01', startTimeLastCandle: '2026-01-03'};

    expect((await source.getCandles(XETRA_FUND, window))[0]?.close).toBe('second');
  });

  it('does not switch sources in an outage, and recovers from it', async () => {
    const {first, second, source} = setup();
    first.outage = new Error('503');

    await expect(source.getLatestCandle(US_STOCK, ONE_DAY)).rejects.toThrow('503');
    expect(second.probe, 'another feed would price the same stock differently').not.toHaveBeenCalled();

    first.outage = undefined;
    expect((await source.getLatestCandle(US_STOCK, ONE_DAY)).close).toBe('first');
  });

  it('keeps an instrument with its source once found', async () => {
    const {first, source} = setup();
    await source.getLatestCandle(XETRA_FUND, ONE_DAY);
    await source.getLatestCandle(XETRA_FUND, ONE_DAY);

    expect(first.probe).toHaveBeenCalledTimes(1);
  });

  it('says why when no source knows the instrument', async () => {
    await expect(setup().source.getLatestCandle(NOWHERE, ONE_DAY)).rejects.toThrow(
      'second has no prices for "NOPE/USD"'
    );
  });

  it('puts one list together from several sources and leaves out what none knows', async () => {
    const {source} = setup();
    const candles = await source.getRecentCandlesForPairs([US_STOCK, XETRA_FUND, NOWHERE], 1, ONE_DAY);

    expect([...candles].map(([key, [candle]]) => [key, candle?.close])).toEqual([
      ['NET/USD', 'first'],
      ['EUNL.XETRA/EUR', 'second'],
    ]);
  });

  it('leaves a list incomplete in an outage rather than filling it from the next source', async () => {
    const {first, second, source} = setup();
    first.outage = new Error('503');

    expect((await source.getRecentCandlesForPairs([US_STOCK], 1, ONE_DAY)).size).toBe(0);
    expect(second.probe).not.toHaveBeenCalled();
  });

  it('forwards the candles of the source it watches until it is unwatched', async () => {
    const {second, source} = setup();
    const listener = vi.fn();
    const topicId = await source.watchCandles(XETRA_FUND, ONE_DAY, '2026-01-01');
    source.on(topicId, listener);

    second.emit(topicId, 'candle');
    source.unwatchCandles(topicId);
    second.emit(topicId, 'late');

    expect(listener.mock.calls).toEqual([['candle']]);
    expect(second.unwatchCandles).toHaveBeenCalledWith(topicId);
    expect(second.listenerCount(topicId)).toBe(0);
  });

  it('ends its watches and disconnects every source', async () => {
    const {first, second, source} = setup();
    const topicId = await source.watchCandles(XETRA_FUND, ONE_DAY, '2026-01-01');
    source.disconnect();

    expect(second.unwatchCandles).toHaveBeenCalledWith(topicId);
    expect(first.disconnect).toHaveBeenCalledOnce();
    expect(second.disconnect).toHaveBeenCalledOnce();
  });

  it('can itself be one of the sources', async () => {
    const {source} = setup();
    const third = new FakeSource('third', [NOWHERE]);

    expect((await new FallbackMarketData(source, third).getLatestCandle(NOWHERE, ONE_DAY)).close).toBe('third');
  });
});
