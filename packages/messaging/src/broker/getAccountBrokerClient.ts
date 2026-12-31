import {
  AlpacaBroker,
  AlpacaMarketData,
  EODHDMarketData,
  FallbackMarketData,
  getBrokerClient,
  IbkrBroker,
  type Broker,
  type CandleFeed,
  type MarketDataSource,
} from '@typedtrader/exchange';
import {Account, type AccountAttributes} from '../database/models/Account.js';

let eodhd: EODHDMarketData | undefined;

/** One for the whole bot, since its free plan allows 20 requests a day and only a shared cache saves them. */
function getEODHD(): EODHDMarketData | undefined {
  const apiKey = process.env.EODHD_API_KEY?.trim();
  return apiKey ? (eodhd ??= new EODHDMarketData({apiKey})) : undefined;
}

/**
 * Build a `MarketDataSource` from an account's stored credentials. Only brokers that expose
 * historical bars / a candle stream qualify; others throw so the caller surfaces a clear error
 * instead of constructing a broker that will fail later on a candle call.
 *
 * With `EODHD_API_KEY` set, instruments the account does not know, like funds on Xetra, get daily
 * candles from EODHD.
 *
 * Cheap to call repeatedly: this returns a fresh `AlpacaMarketData` wrapper, but the wrapper
 * does NOT own a socket. The actual WebSocket lives in the process-global `alpacaWebSocket`
 * singleton, which dedupes by `${apiKey}:${source}`. So a Trading212 account that references
 * the same Alpaca account the user added directly shares one socket per source (Alpaca allows
 * only one connection per API key), rather than opening a second one and tripping its
 * "connection limit exceeded" (406) error.
 */
export function buildMarketDataFromAccount(source: AccountAttributes): MarketDataSource {
  switch (source.exchange) {
    case AlpacaBroker.NAME: {
      const alpaca = new AlpacaMarketData({
        apiKey: source.apiKey,
        apiSecret: source.apiSecret,
        usePaperTrading: source.isPaper,
      });
      const fallback = getEODHD();
      return fallback ? new FallbackMarketData(alpaca, fallback) : alpaca;
    }
    default:
      throw new Error(
        `Account "${source.name}" (${source.exchange}) cannot be used as a market-data source — it has no market-data feed.`
      );
  }
}

/**
 * Resolve the market-data source referenced by an account, if any. Brokers without their own
 * feed (e.g. Trading212) point at another account via `marketDataAccountId`; this loads that
 * account (enforcing the same-user ownership rule) and turns it into a `MarketDataSource`.
 */
function resolveMarketData(account: AccountAttributes): MarketDataSource | undefined {
  /*
   * Explicitly check null (DB default) and undefined (legacy rows / test fixtures) so a
   * stray 0 / NaN isn't silently treated as "no data source" — it falls through to the
   * lookup below and surfaces a targeted "not found" error instead.
   */
  if (account.marketDataAccountId === null || account.marketDataAccountId === undefined) {
    return undefined;
  }

  const source = Account.findByUserIdAndId(account.userId, account.marketDataAccountId);
  if (!source) {
    throw new Error(
      `Market-data source account (ID: ${account.marketDataAccountId}) for "${account.name}" was not found. Re-add the account with a valid data source.`
    );
  }

  return buildMarketDataFromAccount(source);
}

/**
 * Build a broker client for a stored account, wiring in an external market-data source when the
 * broker needs one. Use this everywhere instead of calling `getBrokerClient` directly with raw
 * credentials, so Trading212 (and any other feed-less broker) gets its data source resolved.
 */
export function getAccountBrokerClient(account: AccountAttributes): Broker & CandleFeed {
  if (account.exchange === IbkrBroker.NAME && (!account.apiKey || !account.apiSecret)) {
    throw new Error(
      `Stored IBKR account "${account.name}" has no username and password, so its gateway principal cannot be verified. Reconnect the account with credentials.`
    );
  }

  const marketData = resolveMarketData(account);
  const onAccountIdResolved =
    account.exchange === IbkrBroker.NAME && !account.brokerAccountId
      ? (brokerAccountId: string) => {
          Account.update(account.id, {brokerAccountId});
        }
      : undefined;

  return getBrokerClient(
    {
      ...(account.brokerAccountId ? {accountId: account.brokerAccountId} : {}),
      apiKey: account.apiKey,
      apiSecret: account.apiSecret,
      exchangeId: account.exchange,
      isPaper: account.isPaper,
    },
    marketData || onAccountIdResolved ? {marketData, onAccountIdResolved} : undefined
  );
}

/** The durable identity to store after a connection test; only IBKR needs one for session binding. */
export async function getVerifiedBrokerAccountId(client: Broker): Promise<string | null> {
  return client instanceof IbkrBroker ? client.getAccountId() : null;
}
