import {writeFileSync} from 'node:fs';
import path from 'node:path';
import {readSheet} from 'read-excel-file/node';
import {GicsSector} from '../util/sector/GicsSector.js';

/**
 * Rebuilds the S&P 500 sector table from the daily holdings of the eleven SPDR sector funds. Together they
 * hold every S&P 500 member exactly once, so the fund that holds a stock names its GICS sector. Run
 * it after an index rebalance with `npm run sectors:update`.
 *
 * @see https://www.ssga.com/us/en/intermediary/etfs/the-select-sector-spdr-trust
 */
const outputFile = path.join(import.meta.dirname, '../util/sector/sp500Sectors.json');

/** Stock rows are the ones with a SEDOL, which leaves out the header, cash, money market and futures lines. */
async function readTickers(etf: string) {
  const url = `https://www.ssga.com/us/en/intermediary/library-content/products/fund-data/etfs/us/holdings-daily-us-en-${etf.toLowerCase()}.xlsx`;
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Downloading "${url}" failed with HTTP ${response.status}.`);
  }

  const rows = await readSheet(await response.arrayBuffer());
  return {
    etf,
    tickers: rows.filter(([, , , sedol]) => /^[0-9A-Z]{7}$/.test(String(sedol))).map(([, ticker]) => String(ticker)),
  };
}

const sectorEtfBySymbol = new Map<string, string>();

for (const {etf, tickers} of await Promise.all(Object.keys(GicsSector).map(readTickers))) {
  for (const ticker of tickers) {
    const known = sectorEtfBySymbol.get(ticker);
    if (known) {
      throw new Error(`"${ticker}" is held by both ${known} and ${etf}.`);
    }
    sectorEtfBySymbol.set(ticker, etf);
  }
}

// A layout change on SSGA's side reads as missing rows rather than an error, so a short table must not replace the old one.
if (sectorEtfBySymbol.size < 500) {
  throw new Error(`Only ${sectorEtfBySymbol.size} symbols were read, but the S&P 500 has at least 500.`);
}

const sorted = Object.fromEntries([...sectorEtfBySymbol].sort(([a], [b]) => a.localeCompare(b)));
writeFileSync(outputFile, `${JSON.stringify(sorted, null, 2)}\n`);
console.log(`Wrote ${sectorEtfBySymbol.size} symbols to "${outputFile}".`);
