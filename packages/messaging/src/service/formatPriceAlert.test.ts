import {expect, it} from 'vitest';
import {formatPriceAlert} from './formatPriceAlert.js';

it('says how far the price moved from the baseline', () => {
  const alert = formatPriceAlert(
    {
      accountId: 1,
      alertPrice: '190',
      baselinePrice: '200',
      createdAt: '',
      id: 1,
      intervalMs: 60_000,
      pair: 'SHOP,USD',
      thresholdDirection: 'down',
      thresholdType: 'percent',
      thresholdValue: '5',
    },
    188
  );

  expect(alert).toContain('Diff: -12.00 USD (-6.00%)');
  expect(alert).toContain('Threshold: -5%');
});
