import {expect, it} from 'vitest';
import {withinWindow} from './ibkrBars.js';

it('trims the bars on either side of the window', () => {
  const bars = [1, 2, 3, 4].map(openTimeInMillis => ({
    base: 'SHOP',
    close: '1',
    counter: 'USD',
    high: '1',
    low: '1',
    open: '1',
    openTimeInISO: new Date(openTimeInMillis).toISOString(),
    openTimeInMillis,
    sizeInMillis: 1,
    volume: '1',
  }));

  expect(withinWindow(bars, 2, 3).map(bar => bar.openTimeInMillis)).toEqual([2, 3]);
});
