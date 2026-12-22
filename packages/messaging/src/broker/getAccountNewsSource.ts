import {AlpacaBroker, AlpacaNews, type NewsSource} from '@typedtrader/exchange';
import {getAccountOrError} from '../validation/getAccountOrError.js';

/** The news an account can read: its own when it is with Alpaca, or that of the Alpaca account it takes its candles from. */
export function getAccountNewsSource(userId: string, accountId: number): NewsSource | undefined {
  const account = getAccountOrError(userId, accountId);
  const {apiKey, apiSecret, exchange, isPaper} =
    account.marketDataAccountId === null ? account : getAccountOrError(userId, account.marketDataAccountId);
  return exchange === AlpacaBroker.NAME ? new AlpacaNews({apiKey, apiSecret, usePaperTrading: isPaper}) : undefined;
}
