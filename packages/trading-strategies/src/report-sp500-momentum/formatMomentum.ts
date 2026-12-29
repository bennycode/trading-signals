import {MESSAGE_BREAK} from '../report/Report.js';
import {formatSymbolWithName, stockColumnWidth, TELEGRAM_TABLE_NAME_MAX} from '../util/formatSymbolWithName.js';
import {SP500_TICKERS} from '../util/sp500Tickers.js';
import {type RankedMomentum, hashMomentumRanking, rankDeltaIcon} from './momentumRanks.js';

export function formatMomentum(
  results: RankedMomentum[],
  fromDate: string,
  toDate: string,
  names: Map<string, string>
) {
  const top = 20;
  const lines: string[] = [];

  lines.push(`**S&P 500 Momentum: ${fromDate} → ${toDate}**`, '');

  const winners = results.slice(0, top);
  const losers = results.slice(-top).reverse();

  const stockColWidth = stockColumnWidth(
    [...winners, ...losers].map(r => r.ticker),
    names
  );

  const header = `Rank  ${'Stock'.padEnd(stockColWidth)}  ${'12m Ret'.padStart(9)}  ${'Price'.padStart(9)}`;
  const divider = `----  ${'-'.repeat(stockColWidth)}  ---------  ---------`;

  const renderRow = (displayRank: number, r: RankedMomentum, invertArrow = false) => {
    // Rank number right-aligned, then a single arrow slot so columns stay aligned with or without movement.
    const rank = String(displayRank).padStart(3) + (rankDeltaIcon(r.rankDelta, invertArrow) || ' ');
    const stock = formatSymbolWithName(r.ticker, names, TELEGRAM_TABLE_NAME_MAX).padEnd(stockColWidth);
    const ret = (r.returnPct.toFixed(2) + '%').padStart(9);
    const price = ('$' + r.priceNow.toFixed(2)).padStart(9);
    return `${rank}  ${stock}  ${ret}  ${price}`;
  };

  lines.push(`**Top ${winners.length} Winners (12m return)**`, '```', header, divider);
  for (const winner of winners) {
    lines.push(renderRow(winner.rank, winner));
  }
  lines.push('```', MESSAGE_BREAK, `**Bottom ${losers.length} Losers (12m return)**`, '```', header, divider);
  // Invert the arrow: the losers list is worst-first, so "got worse" means rising toward #1.
  for (const [i, row] of losers.entries()) {
    lines.push(renderRow(i + 1, row, true));
  }
  lines.push(
    '```',
    '',
    `Price = close on ${toDate} (formation-window end), not the live quote — the 12-1 window skips the most recent month.`,
    'Next to the rank: ▲/▼ = moved up/down in this list vs last month, ★ = new entry.',
    `Stocks ranked: ${results.length} / ${SP500_TICKERS.length}`,
    `Result hash: ${hashMomentumRanking(results)} (same as a prior run = ranking unchanged)`,
    '',
    '**Recommendation (based on 12-1 momentum, 3-month hold):** Hold the top winners for 3 months, then re-evaluate.'
  );

  // Disclaimer
  lines.push(
    '',
    'This report implements the 12-1 cross-sectional momentum strategy as described by Jegadeesh & Titman (1993). ' +
      'Their research found that buying past winners and selling past losers yields significant positive returns, ' +
      'a finding replicated across 40+ countries and 200+ years of data. ' +
      'The 12-month formation / 3-month holding combination produced the highest average monthly return of 1.01% ' +
      'in the original study (Wiest, 2023, doi:10.1007/s11408-022-00417-8). ' +
      'However, momentum strategies are subject to sharp drawdowns (especially during market reversals), ' +
      'and past performance does not guarantee future results. ' +
      'Always do your own research and make informed decisions before trading.'
  );

  return lines.join('\n');
}
