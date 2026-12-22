import type {Fill} from '@typedtrader/exchange';
import type {StopNews} from './stopNews.js';

/** Something that happened on an account that its owner should hear about. */
export type TradeEvent = {
  readonly accountId: number;
  readonly accountName: string;
  /** A protective stop sold: the fill says at what price, and what it realised where the broker reports it. */
  readonly fill: Fill;
  readonly kind: 'stopFilled';
  /** Only there when the notifier was wrapped to look it up. */
  readonly news?: StopNews;
  /** The account's owner, e.g. `telegram:123`. */
  readonly userId: string;
};

/**
 * Tells an account's owner about a {@link TradeEvent} through one channel: chat, email, a webhook. Each
 * notifier words the event for its own channel, so a new channel needs no change anywhere else.
 */
export type Notifier = {
  notify(event: TradeEvent): Promise<void>;
};
