import {execFileSync} from 'node:child_process';
import {mkdtempDisposableSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {GicsSector} from '../util/sector/GicsSector.js';

/**
 * Rebuilds the S&P 500 sector table from the daily holdings of the eleven SPDR sector funds. Together they
 * hold every S&P 500 member exactly once, so the fund that holds a stock names its GICS sector. Run
 * it after an index rebalance with `npm run sectors:update`.
 *
 * The holdings come as Excel files, read with the `unzip` binary and pattern matching so the one
 * fixed layout needs no spreadsheet dependency. Every cell in them is a shared string.
 *
 * @see https://www.ssga.com/us/en/intermediary/etfs/the-select-sector-spdr-trust
 */
const outputFile = path.join(import.meta.dirname, '../util/sector/sp500Sectors.json');
using workDirectory = mkdtempDisposableSync(path.join(tmpdir(), 'spdr-holdings-'));

function unzip(file: string, entry: string) {
  return execFileSync('unzip', ['-p', file, entry], {encoding: 'utf8', maxBuffer: 16 * 1024 * 1024});
}

/** Stock rows are the ones with a SEDOL, which leaves out the header, cash, money market and futures lines. */
function readTickers(file: string) {
  const strings = [...unzip(file, 'xl/sharedStrings.xml').matchAll(/<si>(.*?)<\/si>/gs)].map(([, si = '']) =>
    [...si.matchAll(/<t[^>]*>([^<]*)<\/t>/g)].map(([, text]) => text).join('')
  );
  const cell = (row: string, column: string) =>
    strings[Number(new RegExp(`<c r="${column}\\d+" t="s"[^>]*><v>(\\d+)</v>`).exec(row)?.[1])]?.trim();

  return [...unzip(file, 'xl/worksheets/sheet1.xml').matchAll(/<row[^>]*>(.*?)<\/row>/gs)]
    .map(([, row = '']) => ({sedol: cell(row, 'D'), ticker: cell(row, 'B')}))
    .filter(({sedol}) => /^[0-9A-Z]{7}$/.test(sedol ?? ''))
    .map(({ticker = ''}) => ticker);
}

async function download(etf: string) {
  const url = `https://www.ssga.com/us/en/intermediary/library-content/products/fund-data/etfs/us/holdings-daily-us-en-${etf.toLowerCase()}.xlsx`;
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Downloading "${url}" failed with HTTP ${response.status}.`);
  }

  const file = path.join(workDirectory.path, `${etf}.xlsx`);
  writeFileSync(file, Buffer.from(await response.arrayBuffer()));
  return {etf, tickers: readTickers(file)};
}

const sectorEtfBySymbol = new Map<string, string>();

for (const {etf, tickers} of await Promise.all(Object.keys(GicsSector).map(download))) {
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
