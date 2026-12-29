import {expect, it} from 'vitest';
import {FORGOTTEN_AFTER_MS} from './fillGrace.js';
import {RecoveredOrders} from './RecoveredOrders.js';

it('forgets an order once its fill can no longer be on its way', () => {
  const recovered = new RecoveredOrders();
  recovered.remember('old', 'strategy', 0);
  recovered.remember('recent', 'strategy', 1);
  recovered.remember('new', 'strategy', FORGOTTEN_AFTER_MS);

  expect(recovered.has('old', 'strategy')).toBe(false);
  expect(recovered.has('recent', 'strategy')).toBe(true);
  expect(recovered.has('recent', 'other'), 'an order belongs to the strategy that placed it').toBe(false);
});
