import {MESSAGE_BREAK} from '../report/Report.js';
import {formatSymbolWithName, stockColumnWidth, TELEGRAM_TABLE_NAME_MAX} from '../util/formatSymbolWithName.js';
import {SP500_TICKERS} from '../util/sp500Tickers.js';
import {
  GREEN_BREADTH_THRESHOLD_PCT,
  GREEN_RETURN_THRESHOLD_PCT,
  RED_BREADTH_THRESHOLD_PCT,
  RED_RETURN_THRESHOLD_PCT,
  classifyDay,
} from './classifyDay.js';

export interface HeatmapResult {
  ticker: string;
  prevClose: number;
  price: number;
  changePct: number;
}

export function formatHeatmap(results: HeatmapResult[], names: Map<string, string>) {
  const reportDate = new Date().toISOString().slice(0, 10);
  const total = results.length;
  const upCount = results.filter(r => r.changePct > 0).length;
  const breadthPct = total > 0 ? (upCount / total) * 100 : 0;
  const equalWeightedReturnPct = total > 0 ? results.reduce((sum, r) => sum + r.changePct, 0) / total : 0;
  const classification = classifyDay(equalWeightedReturnPct, breadthPct);

  const lines: string[] = [];

  lines.push(
    `**S&P 500 Heatmap: ${reportDate}**`,
    '',
    `Classification: **${classification}**`,
    `Breadth (% up): ${breadthPct.toFixed(1)}% (${upCount} / ${total})`,
    `Equal-weighted return: ${equalWeightedReturnPct.toFixed(2)}%`,
    ''
  );

  const top = 20;
  const winners = results.slice(0, top);
  const losers = results.slice(-top).reverse();

  const stockColWidth = stockColumnWidth(
    [...winners, ...losers].map(r => r.ticker),
    names
  );

  const renderRow = (index: number, r: HeatmapResult) => {
    const stock = formatSymbolWithName(r.ticker, names, TELEGRAM_TABLE_NAME_MAX).padEnd(stockColWidth);
    return `${String(index).padStart(4)}  ${stock}  ${(r.changePct.toFixed(2) + '%').padStart(8)}  ${('$' + r.price.toFixed(2)).padStart(9)}`;
  };

  const table = (rows: readonly HeatmapResult[]) => [
    '```',
    `Rank  ${'Stock'.padEnd(stockColWidth)}  Change    Price`,
    `----  ${'-'.repeat(stockColWidth)}  --------  ---------`,
    ...rows.map((row, index) => renderRow(index + 1, row)),
    '```',
  ];

  lines.push(
    `**Top ${winners.length} Gainers (intraday)**`,
    ...table(winners),
    MESSAGE_BREAK,
    `**Top ${losers.length} Losers (intraday)**`,
    ...table(losers),
    '',
    `Constituents covered: ${total} / ${SP500_TICKERS.length}`,
    '',
    'This report classifies the trading day by combining breadth (share of constituents trading up) ' +
      'with the equal-weighted average intraday return across S&P 500 constituents. ' +
      `The day is labeled **Green** when return > +${GREEN_RETURN_THRESHOLD_PCT}% and breadth > ${GREEN_BREADTH_THRESHOLD_PCT}%, ` +
      `**Red** when return < ${RED_RETURN_THRESHOLD_PCT}% and breadth < ${RED_BREADTH_THRESHOLD_PCT}%, otherwise **Mixed**. ` +
      'Note that an equal-weighted average gives each constituent the same influence, which differs from the ' +
      'cap-weighted SPX index: a handful of mega-caps can drive the official index in a direction that diverges ' +
      'from broad participation. This makes the report useful as a breadth indicator, not as a tracker of SPX itself.',
    '',
    'Compare with the live heatmap: https://finviz.com/map.ashx'
  );

  return lines.join('\n');
}
