import Big from 'big.js';

/** IBKR sends most numbers as strings, and omits them rather than sending zero. */
export function toBig(value: string | number | null | undefined, fallback = '0'): Big {
  if (value === null || value === undefined || value === '') {
    return new Big(fallback);
  }
  return new Big(value);
}
