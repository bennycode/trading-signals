import {describe, expect, it} from 'vitest';
import {SimplifiedHttpError} from '../../../util/SimplifiedHttpError.js';
import {decimalsOf, nextQuantityPrecision, truncateToPrecision} from './quantityPrecision.js';

/** The body a live Trading212 account answered a stop order with on 2026-12-18. */
function precisionRefusal(detail = 'invalid quantity precision 4') {
  return new SimplifiedHttpError({
    data: {
      detail,
      status: 400,
      title: 'Error while placing the order',
      traceId: '30f0894a5b69ce6611728bb136439da0',
      type: '/api-errors/quantity-precision-mismatch',
    },
    status: 400,
  });
}

describe('nextQuantityPrecision', () => {
  it('reads the decimals the venue would have accepted', () => {
    expect(nextQuantityPrecision(precisionRefusal(), 0.12345678)).toBe(4);
  });

  it('reads a precision of any width', () => {
    expect(nextQuantityPrecision(precisionRefusal('invalid quantity precision 8'), 0.123456789)).toBe(8);
  });

  it('steps one decimal off when the message names no number', () => {
    expect(
      nextQuantityPrecision(precisionRefusal('quantity precision is invalid'), 0.12345678),
      'a reworded refusal costs round trips rather than breaking the retry'
    ).toBe(7);
  });

  it('steps a decimal off when the refusal carries no message at all', () => {
    const refusal = new SimplifiedHttpError({
      data: {type: '/api-errors/quantity-precision-mismatch'},
      status: 400,
    });

    expect(
      nextQuantityPrecision(refusal, 0.12345678),
      'the rule is identified by type, so a missing message must not stop the retry'
    ).toBe(7);
  });

  it('gives up once a reworded refusal has walked a quantity down to whole units', () => {
    expect(nextQuantityPrecision(precisionRefusal('quantity precision is invalid'), 12)).toBeUndefined();
  });

  it('ignores an order refused by another rule', () => {
    const refusal = new SimplifiedHttpError({
      data: {detail: 'Selling more equity than owned', type: '/api-errors/selling-equity-not-owned'},
      status: 400,
    });

    expect(nextQuantityPrecision(refusal, 0.12345678), 'only a precision mismatch may be sent again').toBeUndefined();
  });

  it('ignores a body that is not the venue problem shape', () => {
    const refusal = new SimplifiedHttpError({data: 'Bad Gateway', status: 502});

    expect(nextQuantityPrecision(refusal, 0.12345678)).toBeUndefined();
  });

  it('ignores an error that never reached the venue', () => {
    expect(nextQuantityPrecision(new Error('socket hang up'), 0.12345678)).toBeUndefined();
  });
});

describe('decimalsOf', () => {
  it('counts the decimals a quantity carries', () => {
    expect(decimalsOf(320.36823859)).toBe(8);
  });

  it('counts none for a whole quantity', () => {
    expect(decimalsOf(-12)).toBe(0);
  });

  it('counts the decimals a float prints rather than the ones it was written with', () => {
    expect(decimalsOf(9.8), 'Big reads the shortest representation, so trailing noise is not counted').toBe(1);
  });
});

describe('truncateToPrecision', () => {
  it('drops the decimals beyond the cap', () => {
    expect(truncateToPrecision(320.36823859, 4)).toBe(320.3682);
  });

  it('truncates towards zero, so a sell never grows', () => {
    expect(
      Math.abs(truncateToPrecision(-320.36829999, 4)),
      'a sell is sent as a negative quantity and may not round away from zero'
    ).toBeLessThanOrEqual(320.3683);
    expect(truncateToPrecision(-320.36829999, 4)).toBe(-320.3682);
  });

  it('never hands back more than it was given, even on a decimal boundary', () => {
    // Scaling this by 1e4 lands exactly on -16385, so truncating the scaled value would grow the sell.
    const truncated = truncateToPrecision(-1.6384999999999998, 4);

    expect(truncated).toBe(-1.6384);
    expect(Math.abs(truncated), 'a sell may never grow into shares the position does not hold').toBeLessThanOrEqual(
      1.6384999999999998
    );
  });

  it('leaves a quantity that already fits', () => {
    expect(truncateToPrecision(9.8, 4)).toBe(9.8);
  });

  it('keeps whole shares at a precision of zero', () => {
    expect(truncateToPrecision(-4.88, 0)).toBe(-4);
  });
});
