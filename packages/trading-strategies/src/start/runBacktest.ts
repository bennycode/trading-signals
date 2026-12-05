import {readFile} from 'node:fs/promises';
import {parseArgs} from 'node:util';
import {z} from 'zod';
import {AlpacaBrokerMock, AlpacaMarketData, CandleSchema, OrderType, TradingPair} from '@typedtrader/exchange';
import type {Candle} from '@typedtrader/exchange';
import Big from 'big.js';
import {BacktestExecutor} from '../backtest/BacktestExecutor.js';
import {createStrategy, getStrategyNames} from '../strategy/StrategyRegistry.js';

const {values} = parseArgs({
  allowNegative: true,
  options: {
    balance: {default: '10000', short: 'b', type: 'string'},
    config: {default: '{}', short: 'c', type: 'string'},
    data: {short: 'd', type: 'string'},
    'slippage-clamp': {default: true, type: 'boolean'},
    'slippage-rate': {default: '0', type: 'string'},
    strategy: {short: 's', type: 'string'},
  },
});

if (!values.data || !values.strategy) {
  console.log(
    'Usage: tsx src/start/runBacktest.ts --data <candles.json> --strategy <name> [--config <json>] [--balance <amount>] [--slippage-rate <rate>] [--no-slippage-clamp]'
  );
  console.log('');
  console.log('Options:');
  console.log('  --data, -d             Path to candle JSON file');
  console.log('  --strategy, -s         Strategy name from registry');
  console.log('  --config, -c           Strategy config as JSON (default: {})');
  console.log('  --balance, -b          Starting cash in counter currency (default: 10000)');
  console.log('  --slippage-rate        Market-order slippage rate, e.g. 0.001 for 0.1% (default: 0)');
  console.log('  --[no-]slippage-clamp  Keep slipped fills inside the candle range (default: on)');
  console.log('');
  console.log('Available strategies:');
  for (const name of getStrategyNames()) {
    console.log(`  ${name}`);
  }
  process.exit(1);
}

// 1. Load candle data
let raw: string;
try {
  raw = await readFile(values.data, 'utf8');
} catch (error) {
  console.error(
    `Failed to read candle file "${values.data}": ${error instanceof Error ? error.message : String(error)}`
  );
  process.exit(1);
}

let candles: Candle[];
try {
  candles = z.array(CandleSchema).parse(JSON.parse(raw));
} catch (error) {
  console.error(`Invalid candle file "${values.data}": ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}

if (candles.length === 0) {
  console.error(`Candle file "${values.data}" is empty. Need at least one candle to run a backtest.`);
  process.exit(1);
}

const firstCandle = candles[0];
const lastCandle = candles.at(-1);
if (!firstCandle || !lastCandle) {
  console.error(`Candle file "${values.data}" has no usable candles.`);
  process.exit(1);
}
const tradingPair = new TradingPair(firstCandle.base, firstCandle.counter);
const startingBalance = new Big(values.balance);
const slippageRate = new Big(values['slippage-rate']);
const slippageClamp = values['slippage-clamp'];
const counter = tradingPair.counter;

console.log(`Candles:   ${candles.length} from ${values.data}`);
console.log(`Period:    ${firstCandle.openTimeInISO.slice(0, 10)} → ${lastCandle.openTimeInISO.slice(0, 10)}`);
console.log(`Pair:      ${tradingPair.asString('/')}`);
console.log(`Open:      ${firstCandle.open} ${counter}  Close: ${lastCandle.close} ${counter}`);
console.log(`Strategy:  ${values.strategy}`);
console.log(`Config:    ${values.config}`);
console.log(`Balance:   ${startingBalance.toFixed(2)} ${counter}`);
console.log(`Slippage:  ${slippageRate.mul(100).toFixed(2)}%${slippageClamp ? ' (clamped to candle range)' : ''}`);
console.log('---');

// 2. Create strategy from registry
const strategyConfig: unknown = JSON.parse(values.config);
const strategy = createStrategy(values.strategy, strategyConfig);

/*
 * 3. Set up mock exchange (commission-free for US stocks). With Alpaca paper credentials, the mock serves
 * a strategy's warm-up from real candles that closed before the first backtest candle.
 */
const apiKey = process.env.ALPACA_PAPER_API_KEY;
const apiSecret = process.env.ALPACA_PAPER_API_SECRET;
const marketData = apiKey && apiSecret ? new AlpacaMarketData({apiKey, apiSecret, usePaperTrading: true}) : undefined;
console.log(
  `Warmup:    ${marketData ? 'Alpaca candles before the backtest window' : 'none (no Alpaca paper credentials)'}`
);

const exchange = new AlpacaBrokerMock({
  balances: new Map([
    [tradingPair.base, {available: new Big(0), hold: new Big(0)}],
    [tradingPair.counter, {available: startingBalance, hold: new Big(0)}],
  ]),
  feeRates: {
    [OrderType.LIMIT]: new Big(0),
    [OrderType.MARKET]: new Big(0),
  },
  // Omitted rather than passed as undefined, which an optional property no longer accepts.
  ...(marketData ? {marketData} : {}),
  slippage: {clamp: slippageClamp, rate: slippageRate},
});

// 4. Run backtest (the executor calls the strategy's init() before the first candle)
const result = await new BacktestExecutor({
  broker: exchange,
  candles,
  strategy,
  tradingPair,
}).execute();

// 5. Print results
const {performance} = result;

console.log('');
console.log('=== BACKTEST RESULTS ===');
console.log(`Strategy:        ${values.strategy}`);
console.log(`Pair:            ${tradingPair.asString('/')}`);
console.log(`Period:          ${firstCandle.openTimeInISO.slice(0, 10)} → ${lastCandle.openTimeInISO.slice(0, 10)}`);
console.log(`Candles:         ${result.totalCandles}`);
console.log(`Trades:          ${performance.totalTrades}`);
console.log(`Win Rate:        ${performance.winRate.toFixed(1)}%`);
console.log(`Return:          ${performance.returnPercentage.toFixed(2)}%`);
console.log(`Buy & Hold:      ${performance.buyAndHoldReturnPercentage.toFixed(2)}%`);
console.log(`P&L:             ${result.profitOrLoss.toFixed(2)} ${counter}`);
console.log(`Fees:            ${result.totalFees.toFixed(2)} ${counter}`);
console.log(`Max Win Streak:  ${performance.maxWinStreak}`);
console.log(`Max Loss Streak: ${performance.maxLossStreak}`);
console.log(
  `Portfolio:       ${performance.initialPortfolioValue.toFixed(2)} → ${performance.finalPortfolioValue.toFixed(2)} ${counter}`
);
for (const failure of result.failures) {
  console.warn(`Failed decision at ${failure.openTimeInISO}: ${failure.reason}`);
}
for (const skipped of result.skippedAdvices) {
  console.warn(`Run ended at ${skipped.openTimeInISO}, order refused: ${skipped.reason}`);
}
