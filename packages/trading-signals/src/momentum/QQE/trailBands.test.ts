import {trailBands} from './trailBands.js';

describe('trailBands', () => {
  const bands = {isUp: false, longband: 40, shortband: 60} as const;

  it.each([
    {expected: true, previousRsiMa: 60, reason: 'leaving the band upwards is a cross', rsiMa: 61},
    {expected: true, previousRsiMa: 60, reason: 'leaving the band downwards is a cross', rsiMa: 59},
    {expected: false, previousRsiMa: 59, reason: 'touching the band from below is no cross', rsiMa: 60},
    {expected: false, previousRsiMa: 61, reason: 'touching the band from above is no cross', rsiMa: 60},
  ])(
    'turns up only once the upper band is crossed: $previousRsiMa to $rsiMa',
    ({expected, previousRsiMa, reason, rsiMa}) => {
      const {isUp} = trailBands({offset: 10, penultimateBands: bands, previousBands: bands, previousRsiMa, rsiMa});

      expect(isUp, reason).toBe(expected);
    }
  );
});
