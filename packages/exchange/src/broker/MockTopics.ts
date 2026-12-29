import type {EventEmitter} from 'node:events';
import {randomUUID} from 'node:crypto';
import type {Candle, Fill} from './Broker.js';

/** Who listens to a {@link BrokerMock}'s fills and candles, mirroring a real broker's WebSocket streams. */
export class MockTopics {
  readonly #owner: EventEmitter;
  readonly #orderTopics = new Set<string>();
  /** The instrument each candle subscription listens to, by its topic. */
  readonly #candleTopics = new Map<string, string>();

  constructor(owner: EventEmitter) {
    this.#owner = owner;
  }

  watchOrders(): string {
    const topicId = randomUUID();
    this.#orderTopics.add(topicId);
    return topicId;
  }

  watchCandles(instrument: string): string {
    const topicId = randomUUID();
    this.#candleTopics.set(topicId, instrument);
    return topicId;
  }

  publish(fills: readonly Fill[], candle: Candle): void {
    for (const fill of fills) {
      for (const topicId of this.#orderTopics) {
        this.#owner.emit(topicId, fill);
      }
    }
    for (const [topicId, instrument] of this.#candleTopics) {
      if (instrument === `${candle.base}/${candle.counter}`) {
        this.#owner.emit(topicId, candle);
      }
    }
  }

  unwatch(topicId: string): void {
    this.#owner.removeAllListeners(topicId);
    this.#orderTopics.delete(topicId);
    this.#candleTopics.delete(topicId);
  }

  disconnect(): void {
    for (const topicId of [...this.#orderTopics, ...this.#candleTopics.keys()]) {
      this.unwatch(topicId);
    }
  }
}
