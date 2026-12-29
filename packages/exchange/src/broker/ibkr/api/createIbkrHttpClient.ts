import axios, {type AxiosInstance} from 'axios';
import {Agent} from 'node:https';

/**
 * Whether a gateway address is this machine, and so reachable without crossing a network where
 * a certificate would be the only thing proving who answered.
 */
export function isLoopback(gatewayUrl: string): boolean {
  try {
    const {hostname} = new URL(gatewayUrl);
    return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]' || hostname === '::1';
  } catch {
    // An address that will not parse is not one that can be shown to be local.
    return false;
  }
}

export function createIbkrHttpClient(
  gatewayUrl: string,
  waitForSession: (() => Promise<void>) | undefined
): AxiosInstance {
  const client = axios.create({
    baseURL: gatewayUrl,
    /*
     * The gateway generates its own certificate for `localhost`, so a loopback connection has no
     * chain to verify against and verification has to be off. Anywhere else it stays on: a
     * remote gateway crosses a network, and skipping verification there would leave the session
     * open to anyone able to answer in its place. Scoped to this client rather than set
     * process-wide, which would disable verification for every other broker too.
     */
    httpsAgent: new Agent({rejectUnauthorized: !isLoopback(gatewayUrl)}),
  });

  if (waitForSession) {
    client.interceptors.request.use(async config => {
      await waitForSession();
      return config;
    });
  }

  return client;
}
