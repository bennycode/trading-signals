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
 * The holdings come as Excel files. Their sheets are read with the `unzip` binary and plain pattern
 * matching, which covers this one fixed layout without adding a spreadsheet dependency.
 *
 * @see https://www.ssga.com/us/en/intermediary/etfs/the-select-sector-spdr-trust
 */
const outputFile = path.join(import.meta.dirname, '../util/sector/sp500Sectors.json');

function readEntry(file: string, entry: string) {
  return execFileSync('unzip', ['-p', file, entry], {encoding: 'utf8', maxBuffer: 16 * 1024 * 1024});
}

function textOf(xml: string) {
  return [...xml.matchAll(/<t[^>]*>([^<]*)<\/t>/g)].map(([, text]) => text).join('');
}

/** Returns each sheet row as a map from column letter to cell text. */
function readRows(file: string) {
  const sharedStrings = [...readEntry(file, 'xl/sharedStrings.xml').matchAll(/<si>(.*?)<\/si>/gs)].map(([, si]) =>
    textOf(si ?? '')
  );

  return [...readEntry(file, 'xl/worksheets/sheet1.xml').matchAll(/<row[^>]*>(.*?)<\/row>/gs)].map(([, row]) => {
    const cells = new Map<string, string>();
    for (const [, column, attributes, body] of (row ?? '').matchAll(
      /<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>(.*?)<\/c>)/gs
    )) {
      const value = /<v>([^<]*)<\/v>/.exec(body ?? '')?.[1] ?? textOf(body ?? '');
      const isShared = attributes?.includes('t="s"');
      cells.set(column ?? '', (isShared ? sharedStrings[Number(value)] : value)?.trim() ?? '');
    }
    return cells;
  });
}

/** Lists the stock tickers of one fund, skipping cash, money market and futures lines, which have no SEDOL. */
function readTickers(file: string) {
  const rows = readRows(file);
  const headerIndex = rows.findIndex(row => row.get('A') === 'Name' && row.get('B') === 'Ticker');
  if (headerIndex === -1) {
    throw new Error(`No holdings header found in "${file}".`);
  }

  const tickers: string[] = [];
  for (const row of rows.slice(headerIndex + 1)) {
    const ticker = row.get('B');
    if (!ticker) {
      break;
    }
    if (ticker !== '-' && row.get('D') !== '-') {
      tickers.push(ticker);
    }
  }
  return tickers;
}

using workDirectory = mkdtempDisposableSync(path.join(tmpdir(), 'spdr-holdings-'));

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
  console.log(`${etf}: ${tickers.length} holdings`);
}

/*
 * A blank ticker ends a fund's list, so a layout change on SSGA's side would cut it short rather than
 * fail. The index has 500 companies, some with two share classes, so anything below that is a broken
 * download and must not replace the table.
 */
if (sectorEtfBySymbol.size < 500) {
  throw new Error(`Only ${sectorEtfBySymbol.size} symbols were read, but the S&P 500 has at least 500.`);
}

const sorted = Object.fromEntries([...sectorEtfBySymbol].sort(([a], [b]) => a.localeCompare(b)));
writeFileSync(outputFile, `${JSON.stringify(sorted, null, 2)}\n`);
console.log(`Wrote ${sectorEtfBySymbol.size} symbols to "${outputFile}".`);
