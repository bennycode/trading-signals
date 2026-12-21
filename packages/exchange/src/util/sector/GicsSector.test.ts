import {describe, expect, it} from 'vitest';
import {getGicsSector, isSectorEtf} from './GicsSector.js';
import sp500Sectors from './sp500Sectors.json' with {type: 'json'};

describe('getGicsSector', () => {
  it('returns the sector and its SPDR fund for an S&P 500 member', () => {
    expect(getGicsSector('AAPL')).toEqual({etf: 'XLK', name: 'Information Technology'});
    expect(getGicsSector('JPM')).toEqual({etf: 'XLF', name: 'Financials'});
    expect(getGicsSector('BRK.B')).toEqual({etf: 'XLF', name: 'Financials'});
  });

  it('places payment networks in Financials, as GICS has since its 2023 revision', () => {
    expect(getGicsSector('V')?.etf).toBe('XLF');
    expect(getGicsSector('MA')?.etf).toBe('XLF');
  });

  it('returns undefined for symbols outside the S&P 500', () => {
    expect(getGicsSector('XLK')).toBeUndefined();
    expect(getGicsSector('toString'), 'inherited object keys must not count as symbols').toBeUndefined();
  });

  it('only names funds that are sector funds', () => {
    const unknownFunds = Object.values(sp500Sectors).filter(etf => !isSectorEtf(etf));
    expect(unknownFunds).toEqual([]);
  });
});
