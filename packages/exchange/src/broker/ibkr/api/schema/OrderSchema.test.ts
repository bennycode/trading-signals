import {describe, expect, it} from 'vitest';
import {
  IbkrOrderSubmitResponseSchema,
  isIbkrOrderReplyMessage,
  isIbkrOrderSubmitError,
  isIbkrOrderSubmitSuccess,
} from './OrderSubmitSchema.js';

describe('IbkrOrderSubmitResponseSchema', () => {
  /* The payloads are the ones the paper account answered a stop submission with. */
  it('reads a rejection that arrives as a bare object rather than in an array', () => {
    const response = IbkrOrderSubmitResponseSchema.parse({
      error: 'Value for the field Limit Price should be positive.',
    });

    const rejection = response.find(isIbkrOrderSubmitError);
    expect(rejection?.error, 'refusing this shape reports a plainly refused order as one whose fate is unknown').toBe(
      'Value for the field Limit Price should be positive.'
    );
  });

  it('reads an accepted order', () => {
    const response = IbkrOrderSubmitResponseSchema.parse([{order_id: '1211948530', order_status: 'PreSubmitted'}]);

    expect(response.find(isIbkrOrderSubmitSuccess)?.order_id).toBe('1211948530');
  });

  it('reads a confirmation prompt', () => {
    const response = IbkrOrderSubmitResponseSchema.parse([
      {id: 'o1234', isSuppressed: false, message: ['You are about to submit a stop order.']},
    ]);

    expect(response.find(isIbkrOrderReplyMessage)?.message).toEqual(['You are about to submit a stop order.']);
  });

  it('rejects a payload that is neither an order nor a message', () => {
    expect(() => IbkrOrderSubmitResponseSchema.parse({unexpected: true})).toThrow();
  });
});
