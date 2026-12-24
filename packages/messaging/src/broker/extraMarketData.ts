import {EODHDMarketData, TradingPair, type MarketDataSource} from '@typedtrader/exchange';
import {ms} from 'ms';
import {MarketDataSourceKey} from '../database/models/MarketDataSourceKey.js';
import type {MarketDataSourceRow} from '../database/schema.js';

type Provider = MarketDataSourceRow['provider'];

/** Every provider a user can add, and a symbol its free plan covers to test a key with. */
const PROVIDERS: Record<Provider, {create: (apiKey: string) => MarketDataSource; known: string}> = {
  EODHD: {create: apiKey => new EODHDMarketData({apiKey}), known: 'EUNL.XETRA/EUR'},
};

export const PROVIDER_NAMES: readonly Provider[] = ['EODHD'];

/** One per key, since a free plan allows few requests a day and only a shared cache saves them. */
const shared = new Map<string, MarketDataSource>();

function sharedSource({apiKey, provider}: Pick<MarketDataSourceRow, 'apiKey' | 'provider'>): MarketDataSource {
  const key = `${provider}:${apiKey}`;
  const source = shared.get(key) ?? PROVIDERS[provider].create(apiKey);
  shared.set(key, source);
  return source;
}

/** The sources a user added, in the order they are asked. */
export function extraMarketDataOf(userId: string): MarketDataSource[] {
  return MarketDataSourceKey.findByUserId(userId).map(sharedSource);
}

/** Throws unless the provider answers with prices for the key. */
export async function verifyMarketDataKey(provider: Provider, apiKey: string): Promise<void> {
  const {create, known} = PROVIDERS[provider];
  // A source of its own, so a key that does not work leaves nothing behind.
  await create(apiKey).getLatestCandle(TradingPair.fromString(known, '/'), ms('1d'));
}
