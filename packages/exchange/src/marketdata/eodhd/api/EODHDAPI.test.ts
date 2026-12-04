import {describe, expect, it} from 'vitest';
import {EODHDAPI, EODHDPeriod} from './EODHDAPI.js';

/**
 * These cover the arguments that never reach the network. EODHD answers an unparseable date with
 * HTTP 200 and plausible data for a window nobody asked for, so refusing it up front is the only way
 * the mistake becomes visible.
 */
describe('EODHDAPI', {concurrent: false}, () => {
  const api = new EODHDAPI({apiKey: 'test-key'});

  describe('getEod', () => {
    it.each(['28-10-2026', '2026/10/28', 'yesterday'])(
      'refuses the unparseable "from" date "%s"',
      async (from: string) => {
        await expect(api.getEod({from, period: EODHDPeriod.DAILY, symbol: 'ALV.XETRA'})).rejects.toThrow(
          /has to be YYYY-MM-DD/
        );
      }
    );

    it('refuses an unparseable "to" date', async () => {
      await expect(api.getEod({period: EODHDPeriod.DAILY, symbol: 'ALV.XETRA', to: '2026-13'})).rejects.toThrow(
        /"to" has to be YYYY-MM-DD/
      );
    });
  });
});
