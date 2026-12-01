import {readFile} from 'node:fs/promises';
import {parseArgs} from 'node:util';
import {z} from 'zod';
import {
  type Cadence,
  DEFAULT_MOMENTUM_CONFIG,
  type MomentumBar,
  rebalanceIndices,
  simulateBuyAndHold,
  simulateMomentumPortfolio,
  toUniverse,
} from '../portfolio-momentum/momentumPortfolio.js';

/**
 * Runs the cross-sectional momentum portfolio against a benchmark and prints both, so the claim
 * "this beats holding the index" is a number anybody can reproduce rather than an assertion.
 *
 * Bars come from a file rather than a broker: a sweep re-reads the same six years dozens of times,
 * and re-fetching them per run would be slow and would quietly change the answer as the vendor
 * revises history.
 */
const {values} = parseArgs({
  options: {
    benchmark: {short: 'b', type: 'string'},
    cadence: {default: 'monthly', type: 'string'},
    data: {short: 'd', type: 'string'},
    drift: {default: false, type: 'boolean'},
    from: {type: 'string'},
    multiple: {type: 'string'},
    'no-rearm': {default: false, type: 'boolean'},
    'no-stop': {default: false, type: 'boolean'},
    'skip-ranks': {default: '0', type: 'string'},
    to: {type: 'string'},
    top: {default: '20', type: 'string'},
  },
});

if (!values.data || !values.benchmark) {
  console.info(
    'Usage: tsx src/start/runMomentumBacktest.ts --data <bars.json> --benchmark <benchmark.json> [--top 20] [--multiple 2] [--no-stop] [--no-rearm] [--from YYYY-MM-DD] [--to YYYY-MM-DD]'
  );
  console.info('');
  console.info('Both files map a symbol to an array of daily bars: {o, h, l, c, t}.');
  process.exit(1);
}

/** The shape the fetch script writes, which is Alpaca's bar with its own field names. */
const VendorBarSchema = z.looseObject({
  c: z.number(),
  h: z.number(),
  l: z.number(),
  o: z.number(),
  t: z.string(),
});
const VendorBarsSchema = z.record(z.string(), z.array(VendorBarSchema));

function toMomentumBars(bars: z.infer<typeof VendorBarsSchema>[string]): MomentumBar[] {
  return bars.map(bar => ({close: bar.c, day: bar.t.slice(0, 10), high: bar.h, low: bar.l, open: bar.o}));
}

async function load(path: string) {
  const raw: unknown = JSON.parse(await readFile(path, 'utf8'));
  const parsed = VendorBarsSchema.safeParse(raw);
  if (!parsed.success) {
    console.error(`Invalid bar file "${path}": ${parsed.error.message}`);
    process.exit(1);
  }
  return parsed.data;
}

const universeFile = await load(values.data);
const benchmarkFile = await load(values.benchmark);

const benchmarkSymbol = Object.keys(benchmarkFile)[0];
const benchmarkBars = benchmarkSymbol === undefined ? undefined : benchmarkFile[benchmarkSymbol];
if (!benchmarkSymbol || !benchmarkBars || benchmarkBars.length === 0) {
  console.error(`"${values.benchmark}" holds no benchmark bars.`);
  process.exit(1);
}

/* The benchmark sets the calendar: it trades every session the market is open. */
const benchmark = toMomentumBars(benchmarkBars);
const allDays = benchmark.map(bar => bar.day).filter(day => (values.to === undefined ? true : day <= values.to));
const bySymbol = new Map(Object.entries(universeFile).map(([symbol, bars]) => [symbol, toMomentumBars(bars)]));
const universe = toUniverse(bySymbol, allDays);

/** Anything but the two faster cadences means the monthly one the report publishes on. */
function toCadence(value: string | undefined): Cadence {
  return value === 'daily' || value === 'weekly' ? value : 'monthly';
}

const config = {
  ...DEFAULT_MOMENTUM_CONFIG,
  cadence: toCadence(values.cadence),
  exit: values['no-stop']
    ? ({kind: 'none'} as const)
    : ({atrMultiple: Number(values.multiple ?? '2'), kind: 'atrFloor', reArm: !values['no-rearm']} as const),
  skipRanks: Number(values['skip-ranks']),
  topN: Number(values.top),
  weighting: values.drift ? ('drift' as const) : ('equal' as const),
};

const warmUp = config.formationDays + config.skipDays;
const startIndex = Math.max(warmUp, values.from === undefined ? warmUp : allDays.findIndex(day => day >= values.from!));
const firstRebalance = rebalanceIndices(allDays, startIndex, config.cadence)[0] ?? startIndex;

/*
 * Both runs start on the same day. Scoring a strategy that begins after a warm-up against a
 * benchmark measured from the first available bar would hand one of them months the other never saw.
 */
const held = simulateBuyAndHold(benchmark, allDays, firstRebalance, config.costPerSide);
const strategy = simulateMomentumPortfolio(universe, config, startIndex);

const pct = (wealth: number) => `${((wealth - 1) * 100).toFixed(1)}%`;
const draw = (value: number) => `${(value * 100).toFixed(1)}%`;

console.info('');
console.info(`  window            ${allDays[firstRebalance]} to ${allDays.at(-1)}`);
console.info(`  universe          ${bySymbol.size} symbols`);
console.info(
  `  signal            ${config.formationDays}-day formation, ${config.skipDays}-day skip, ranks ${config.skipRanks + 1}-${config.skipRanks + config.topN}, ${config.cadence}, ${config.weighting} weights`
);
console.info(
  `  exit              ${config.exit.kind === 'none' ? 'none' : `${config.exit.atrMultiple}x ATR floor${config.exit.reArm ? ', re-armed each rebalance' : ' from entry'}`}`
);
console.info(`  cost              ${(config.costPerSide * 200).toFixed(2)}% round trip`);
console.info('');
console.info(
  `  ${benchmarkSymbol}, held        ${pct(held.wealth).padStart(9)}   drawdown ${draw(held.drawdown).padStart(7)}`
);
console.info(
  `  momentum          ${pct(strategy.wealth).padStart(9)}   drawdown ${draw(strategy.drawdown).padStart(7)}   stopped ${strategy.stoppedPct.toFixed(0)}%   ${strategy.rebalances} rebalances`
);
console.info('');

const beatsBenchmark = strategy.wealth > held.wealth;
console.info(`  ${beatsBenchmark ? 'BEATS' : 'LOSES TO'} ${benchmarkSymbol} by ${pct(strategy.wealth / held.wealth)}`);
console.info('');

/* A non-zero exit code makes "did it beat the benchmark" readable from a script or from CI. */
process.exit(beatsBenchmark ? 0 : 1);
