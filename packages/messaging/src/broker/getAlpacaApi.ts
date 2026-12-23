import {AlpacaAPI, AlpacaBroker} from '@typedtrader/exchange';
import {getAccountOrError} from '../validation/getAccountOrError.js';

/**
 * Reports read Alpaca's market data, whichever broker the account they were given trades on: one
 * without a feed of its own brings the Alpaca account it is linked to.
 */
export function getAlpacaApi(userId: string, accountId: number): AlpacaAPI {
  const account = getAccountOrError(userId, accountId);
  const source =
    account.exchange === AlpacaBroker.NAME || account.marketDataAccountId === null
      ? account
      : getAccountOrError(userId, account.marketDataAccountId);
  if (source.exchange !== AlpacaBroker.NAME) {
    throw new Error(
      `Reports need market data from Alpaca, but account "${account.name}" is on ${account.exchange} and not linked to an Alpaca account.`
    );
  }
  return new AlpacaAPI({apiKey: source.apiKey, apiSecret: source.apiSecret, usePaperTrading: source.isPaper});
}
