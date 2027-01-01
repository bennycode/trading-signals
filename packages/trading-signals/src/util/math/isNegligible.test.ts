import {isNegligible} from './isNegligible.js';

describe('isNegligible', () => {
  it('recognizes rounding residue relative to the scale', () => {
    expect(isNegligible(1e-14, 100)).toBe(true);
    expect(isNegligible(-1e-14, 100)).toBe(true);
    expect(isNegligible(0, 0)).toBe(true);
  });

  it('keeps the smallest price moves, no matter how cheap or expensive the asset is', () => {
    expect(isNegligible(0.01, 100_000)).toBe(false);
    expect(isNegligible(0.00000001, 0.00001)).toBe(false);
    expect(isNegligible(-0.01, -100_000)).toBe(false);
  });
});
