import sp500Sectors from './sp500Sectors.json' with {type: 'json'};

/**
 * The eleven GICS sectors, keyed by the SPDR fund that tracks each one inside the S&P 500. GICS is the
 * classification S&P and MSCI use for their indexes, so these funds are the sector benchmarks a stock's
 * relative strength is usually measured against.
 *
 * @see https://www.msci.com/indexes/index-resources/gics
 */
export const GicsSector = {
  XLB: 'Materials',
  XLC: 'Communication Services',
  XLE: 'Energy',
  XLF: 'Financials',
  XLI: 'Industrials',
  XLK: 'Information Technology',
  XLP: 'Consumer Staples',
  XLRE: 'Real Estate',
  XLU: 'Utilities',
  XLV: 'Health Care',
  XLY: 'Consumer Discretionary',
} as const;

export type SectorEtf = keyof typeof GicsSector;

export type GicsSectorMatch = {
  readonly etf: SectorEtf;
  readonly name: (typeof GicsSector)[SectorEtf];
};

export function isSectorEtf(value: string): value is SectorEtf {
  return Object.hasOwn(GicsSector, value);
}

const sectorEtfBySymbol = new Map(Object.entries(sp500Sectors));

/**
 * Looks up the GICS sector of an S&P 500 member and the SPDR fund to benchmark it against. Returns
 * `undefined` for symbols outside the index. The table is a snapshot of the funds' holdings, so a
 * stock that joined the index after the last `npm run sectors:update` is not found yet.
 */
export function getGicsSector(symbol: string): GicsSectorMatch | undefined {
  const etf = sectorEtfBySymbol.get(symbol);
  return etf !== undefined && isSectorEtf(etf) ? {etf, name: GicsSector[etf]} : undefined;
}
