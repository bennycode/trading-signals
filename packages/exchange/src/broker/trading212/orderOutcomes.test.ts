import {expect, it} from 'vitest';
import {HistoryOrderSchema} from './api/schema/HistoryOrderSchema.js';
import {isIdentifiedFill} from './orderOutcomes.js';

it('leaves out a fill that names no order', () => {
  const fill = {price: 10, quantity: 1};

  expect(isIdentifiedFill(HistoryOrderSchema.parse({fill, order: {id: 1, status: 'FILLED'}}))).toBeTruthy();
  expect(isIdentifiedFill(HistoryOrderSchema.parse({fill, order: {status: 'FILLED'}}))).toBeFalsy();
});
