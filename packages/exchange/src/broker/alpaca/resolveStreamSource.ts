import type {AlpacaBars} from './AlpacaBars.js';

/** The free plan streams the IEX exchange; Algo Trader Plus streams the consolidated SIP feed. */
export const StreamSource = {
  CRYPTO: 'v1beta3/crypto/us',
  STOCK_IEX: 'v2/iex',
  STOCK_SIP: 'v2/sip',
} as const;

export async function resolveStreamSource(bars: AlpacaBars, symbol: string, isCrypto: boolean): Promise<string> {
  if (isCrypto) {
    return StreamSource.CRYPTO;
  }
  return (await bars.resolveStockFeed(symbol)) === 'sip' ? StreamSource.STOCK_SIP : StreamSource.STOCK_IEX;
}
