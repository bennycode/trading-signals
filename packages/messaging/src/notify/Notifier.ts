import type {Fill} from '@typedtrader/exchange';

export type StopNewsHeadline = {
  readonly createdAt: string;
  readonly headline: string;
  readonly source: string;
  readonly url: string;
};

/**
 * News looked up when a protective stop filled, so the owner can tell a company-specific event from
 * a market-wide drawdown. The four states stay distinct on purpose: an empty US lookup is itself a
 * signal, while a non-US listing or missing feed has no coverage to read.
 */
export type StopNews =
  | {
      readonly articles: readonly [StopNewsHeadline, ...StopNewsHeadline[]];
      readonly kind: 'found';
      readonly lookbackDays: number;
    }
  | {readonly kind: 'empty'; readonly lookbackDays: number}
  | {readonly kind: 'unsupportedVenue'}
  | {readonly kind: 'unavailable'};

/** Something that happened on an account that its owner should hear about. */
export type TradeEvent = {
  readonly accountId: number;
  readonly accountName: string;
  /** A protective stop sold: the fill says at what price, and what it realised where the broker reports it. */
  readonly fill: Fill;
  readonly kind: 'stopFilled';
  /** Recent headlines for the symbol, or why none are shown. */
  readonly news?: StopNews | undefined;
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
