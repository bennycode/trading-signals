import {MESSAGE_BREAK} from '../report/Report.js';
import {formatSymbolWithName, stockColumnWidth, TELEGRAM_TABLE_NAME_MAX} from '../util/formatSymbolWithName.js';
import type {ScanResult} from './scanSymbol.js';

type ScalpScan = {
  config: {erThreshold: number; lookbackDays: number};
  names: Map<string, string>;
  scalpFriendly: ScanResult[];
  total: number;
  trending: ScanResult[];
};

export function formatScalpScan({config, names, scalpFriendly, total, trending}: ScalpScan) {
  const lines: string[] = [];
  const top = 20;

  const scalpFriendlyTop = scalpFriendly.slice(0, top);
  const trendingTop = trending.slice(0, top);

  const stockColWidth = stockColumnWidth(
    [...scalpFriendlyTop, ...trendingTop].map(r => r.symbol),
    names
  );

  // Message 1: header + top scalp-friendly table
  lines.push(
    `**Scalp Scanner: ${total} stocks analyzed**`,
    `Lookback: ${config.lookbackDays} trading days | ER threshold: ${config.erThreshold}`,
    '',
    `**Top ${scalpFriendlyTop.length} Scalp-Friendly Stocks (lowest ER = most choppy)**`,
    '```',
    `Rank  ${'Stock'.padEnd(stockColWidth)}  ER     ATR%    Offset`,
    `----  ${'-'.repeat(stockColWidth)}  -----  ------  -------`
  );
  for (const [i, r] of scalpFriendlyTop.entries()) {
    const stock = formatSymbolWithName(r.symbol, names, TELEGRAM_TABLE_NAME_MAX).padEnd(stockColWidth);
    lines.push(
      `${String(i + 1).padStart(4)}  ${stock}  ${r.er.toFixed(2).padStart(5)}  ${(r.atrPct.toFixed(1) + '%').padStart(6)}  ${r.suggestedOffset.padStart(7)}`
    );
  }
  lines.push('```');

  // Message 2: top trending table
  lines.push(
    MESSAGE_BREAK,
    `**Top ${trendingTop.length} Trending Stocks (highest ER = most directional)**`,
    '```',
    `Rank  ${'Stock'.padEnd(stockColWidth)}  ER     ATR%`,
    `----  ${'-'.repeat(stockColWidth)}  -----  ------`
  );
  for (const [i, r] of trendingTop.entries()) {
    const stock = formatSymbolWithName(r.symbol, names, TELEGRAM_TABLE_NAME_MAX).padEnd(stockColWidth);
    lines.push(
      `${String(i + 1).padStart(4)}  ${stock}  ${r.er.toFixed(2).padStart(5)}  ${(r.atrPct.toFixed(1) + '%').padStart(6)}`
    );
  }
  lines.push('```');

  // Message 3: top picks + summary + disclaimer
  lines.push(MESSAGE_BREAK);
  const pickCount = 5;
  const picks = scalpFriendly.filter(r => r.atrPct >= 2.0).slice(0, pickCount);
  if (picks.length > 0) {
    const pickColWidth = stockColumnWidth(
      picks.map(r => r.symbol),
      names
    );
    lines.push(
      `**Top Picks for Scalping (low ER + ATR >= 2%)**`,
      '```',
      `Rank  ${'Stock'.padEnd(pickColWidth)}  ER     ATR%    Offset`,
      `----  ${'-'.repeat(pickColWidth)}  -----  ------  -------`
    );
    for (const [i, r] of picks.entries()) {
      const stock = formatSymbolWithName(r.symbol, names, TELEGRAM_TABLE_NAME_MAX).padEnd(pickColWidth);
      lines.push(
        `${String(i + 1).padStart(4)}  ${stock}  ${r.er.toFixed(2).padStart(5)}  ${(r.atrPct.toFixed(1) + '%').padStart(6)}  ${r.suggestedOffset.padStart(7)}`
      );
    }
    lines.push('```');
  } else {
    lines.push(`No strong scalp candidates found (need low ER + ATR >= 2%).`);
  }

  // Summary
  lines.push('', `Summary: ${scalpFriendly.length} scalp-friendly / ${trending.length} trending / ${total} total`);

  // Disclaimer
  lines.push(
    '',
    'This report is for informational purposes only. Always do your own research and make informed decisions before trading. Past range efficiency does not guarantee future price behavior.'
  );

  return lines.join('\n');
}
