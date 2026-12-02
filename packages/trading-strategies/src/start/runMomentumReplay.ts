import {readFile, writeFile} from 'node:fs/promises';
import {parseArgs} from 'node:util';
import {AlpacaAPI} from '@typedtrader/exchange';
import {z} from 'zod';
import {
  DEFAULT_MOMENTUM_CONFIG,
  type MomentumBar,
  simulateBuyAndHold,
  simulateMomentumPortfolio,
  toUniverse,
} from '../portfolio-momentum/momentumPortfolio.js';
import {replayIntervalStrategy} from '../portfolio-momentum/replayIntervalStrategy.js';
import {
  MomentumPortfolioSchema,
  MomentumPortfolioStrategy,
} from '../strategy-momentum-portfolio/MomentumPortfolioStrategy.js';
import {SP500_TICKERS} from '../util/sp500Tickers.js';

/**
 * Measures the strategy the bot runs, by waking its `onTrigger` once per trading day against
 * history. Prints the index beside it, and the standalone simulation beside both: the simulation
 * carries its own copy of the decision, so the gap between the two columns is what the live path
 * gives up.
 *
 * Bars are cached to `--data` on the first run. Re-fetching them per run would be slow and would
 * quietly change the answer as the vendor revises history.
 */
const {values} = parseArgs({
  options: {
    benchmark: {default: 'SPY', type: 'string'},
    cash: {default: '100000', type: 'string'},
    data: {short: 'd', type: 'string'},
    from: {type: 'string'},
    live: {default: false, type: 'boolean'},
    multiple: {type: 'string'},
    top: {default: `${DEFAULT_MOMENTUM_CONFIG.topN}`, type: 'string'},
    years: {default: '6', type: 'string'},
  },
});

if (!values.data) {
  console.info(
    'Usage: tsx src/start/runMomentumReplay.ts --data <cache.json> [--years 6] [--top 20] [--from YYYY-MM-DD]'
  );
  process.exit(1);
}

const BarSchema = z.looseObject({c: z.number(), h: z.number(), l: z.number(), o: z.number(), t: z.string()});
const CacheSchema = z.record(z.string(), z.array(BarSchema));

const BATCH = 40;
const PAGE_LIMIT = 10_000;

async function fetchHistory(symbols: readonly string[], start: string, end: string) {
  const prefix = values.live ? 'ALPACA_LIVE' : 'ALPACA_PAPER';
  const apiKey = process.env[`${prefix}_API_KEY`];
  const apiSecret = process.env[`${prefix}_API_SECRET`];
  if (!apiKey || !apiSecret) {
    console.error(`Missing ${prefix}_API_KEY and/or ${prefix}_API_SECRET in the environment.`);
    process.exit(1);
  }
  const api = new AlpacaAPI({apiKey, apiSecret, usePaperTrading: !values.live});
  const out: Record<string, z.infer<typeof BarSchema>[]> = {};

  for (let index = 0; index < symbols.length; index += BATCH) {
    const batch = symbols.slice(index, index + BATCH);
    let pageToken: string | undefined;
    do {
      const response = await api.getStockBars({
        adjustment: AlpacaAPI.CONTINUOUS_PRICE_ADJUSTMENT,
        end,
        feed: 'iex',
        limit: PAGE_LIMIT,
        ...(pageToken === undefined ? {} : {page_token: pageToken}),
        start,
        symbols: batch.join(','),
        timeframe: '1Day',
      });
      for (const [symbol, bars] of Object.entries(response.bars)) {
        out[symbol] = [...(out[symbol] ?? []), ...bars];
      }
      pageToken = response.next_page_token ?? undefined;
    } while (pageToken);
    console.info(`  fetched ${Math.min(index + BATCH, symbols.length)}/${symbols.length} symbols`);
  }
  return out;
}

const end = new Date().toISOString();
const start = new Date(Date.now() - Number(values.years) * 365.25 * 86_400_000).toISOString();
const symbols = [...new Set([values.benchmark, ...SP500_TICKERS])];

let cached: z.infer<typeof CacheSchema>;
try {
  cached = CacheSchema.parse(JSON.parse(await readFile(values.data, 'utf8')));
  console.info(`  reusing ${Object.keys(cached).length} symbols from ${values.data}`);
} catch {
  console.info(`  fetching ${symbols.length} symbols, ${values.years} years`);
  cached = await fetchHistory(symbols, start, end);
  await writeFile(values.data, JSON.stringify(cached));
  console.info(`  wrote ${values.data}`);
}

const toBars = (bars: z.infer<typeof BarSchema>[]): MomentumBar[] =>
  bars.map(bar => ({close: bar.c, day: bar.t.slice(0, 10), high: bar.h, low: bar.l, open: bar.o}));

const benchmarkBars = toBars(cached[values.benchmark] ?? []);
if (benchmarkBars.length === 0) {
  console.error(`No bars for the benchmark "${values.benchmark}".`);
  process.exit(1);
}

/* The benchmark sets the calendar: it trades every session the market is open. */
const days = benchmarkBars.map(bar => bar.day);
const bySymbol = new Map(
  Object.entries(cached)
    .filter(([symbol]) => symbol !== values.benchmark)
    .map(([symbol, bars]) => [symbol, toBars(bars)])
);

const config = {...DEFAULT_MOMENTUM_CONFIG, topN: Number(values.top)};
const warmUp = config.formationDays + config.skipDays;
const fromIndex = Math.max(
  warmUp,
  values.from === undefined ? warmUp : days.findIndex(day => day >= (values.from ?? ''))
);
const startCash = Number(values.cash);

/* Left to the schema unless asked, so the run reports the exit the bot would actually place. */
const settings = MomentumPortfolioSchema.parse({
  dryRun: false,
  topN: Number(values.top),
  ...(values.multiple === undefined ? {} : {atrMultiple: Number(values.multiple)}),
});
const atrMultiple = settings.atrMultiple;
const strategy = new MomentumPortfolioStrategy(settings);
const replay = await replayIntervalStrategy({bySymbol, days, fromIndex, startCash, strategy});

const held = simulateBuyAndHold(benchmarkBars, days, fromIndex, config.costPerSide);
const universe = toUniverse(bySymbol, days);
const simulated = simulateMomentumPortfolio(universe, config, fromIndex);
/* The same simulation with its floors removed, which is the protection the live path never places. */
const unprotected = simulateMomentumPortfolio(universe, {...config, exit: {kind: 'none'}}, fromIndex);

const pct = (ratio: number) => `${((ratio - 1) * 100).toFixed(1)}%`;
const draw = (value: number) => `${(value * 100).toFixed(1)}%`;

console.info('');
console.info(`  window            ${days[fromIndex]} to ${days.at(-1)}`);
console.info(`  universe          ${bySymbol.size} symbols, top ${config.topN}`);
console.info(`  live exit         ${atrMultiple > 0 ? `${atrMultiple}x ATR floor, re-armed each rebalance` : 'none'}`);
console.info('');
console.info(
  `  ${values.benchmark}, held        ${pct(held.wealth).padStart(9)}   drawdown ${draw(held.drawdown).padStart(7)}`
);
console.info(
  `  live path         ${pct(replay.wealth / startCash).padStart(9)}   drawdown ${draw(replay.drawdown).padStart(7)}   ${replay.fills} fills, ${atrMultiple > 0 ? `${atrMultiple}x floor, ${replay.stopped} stopped` : 'no floor'}`
);
console.info(
  `  simulation        ${pct(simulated.wealth).padStart(9)}   drawdown ${draw(simulated.drawdown).padStart(7)}   stopped ${simulated.stoppedPct.toFixed(0)}%`
);
console.info(
  `  simulation, bare  ${pct(unprotected.wealth).padStart(9)}   drawdown ${draw(unprotected.drawdown).padStart(7)}   no floors`
);
console.info('');

const refusals = replay.messages.filter(text => text.includes('refused'));
const deferrals = replay.messages.filter(text => text.includes('No buys'));
console.info(`  rebalances        ${replay.messages.filter(text => text.includes('Momentum rebalance')).length}`);
console.info(`  refused           ${refusals.length}`);
console.info(`  buys deferred     ${deferrals.length}`);
console.info('');
if (refusals[0]) {
  console.info(`  first refusal     ${refusals[0].replace(/\n/g, ' ')}`);
  console.info('');
}
