import type {CliBroker} from './cliBroker.js';
import {TradingPair, getGicsSector} from '@typedtrader/exchange';
import {formatHealthReport, scoreChartHealth} from './cliHealth.js';
import type {Options} from './cliInvocation.js';

/** Scores the chart health of the pair, as a table for a reader or as JSON. */
export async function readHealth(
  broker: CliBroker,
  pair: TradingPair,
  {count, values}: {count: number; values: Options}
) {
  /*
   * Left unnamed, an S&P 500 member is measured against the SPDR fund of its GICS sector. Those
   * funds trade in USD, so a listing in another currency stays without a benchmark. The lookup
   * goes by market symbol, so a broker's own name for the stock finds its sector too.
   */
  const benchmark =
    values.benchmark ??
    (pair.counter === 'USD' ? getGicsSector((await broker.toSymbolPair(pair)).base)?.etf : undefined);
  const report = await scoreChartHealth(broker, pair, {
    asOf: values.date,
    benchmark: benchmark === undefined ? undefined : new TradingPair(benchmark, pair.counter),
    count,
  });
  return values.table
    ? {text: formatHealthReport(pair.base, report, benchmark)}
    : {json: {...report, benchmark: benchmark ?? null}};
}
