import type {CandleFeed} from '@typedtrader/market-data';
import type {Broker} from './Broker.js';
import {getBrokerClient} from './getBrokerClient.js';
import {IbkrBroker} from './ibkr/IbkrBroker.js';

/**
 * Build a broker client and prove its credentials are authorized by issuing a network request.
 */
export async function getAuthenticatedBrokerClient(
  ...args: Parameters<typeof getBrokerClient>
): Promise<Broker & CandleFeed> {
  const [account] = args;
  if (account.exchangeId === IbkrBroker.NAME && (!account.apiKey || !account.apiSecret)) {
    throw new Error(
      'Verifying an IBKR account requires both its username and password. A credentialless client may use a manually authenticated gateway, but it cannot enroll a stored account.'
    );
  }

  const client = getBrokerClient(...args);
  await client.verifyCredentials();
  return client;
}
