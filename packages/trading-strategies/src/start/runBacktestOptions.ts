import {parseArgs} from 'node:util';
import {getStrategyNames} from '../strategy/StrategyRegistry.js';

/** Reads the command line, or explains the options and ends the process when a required one is missing. */
export function readBacktestOptions() {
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

  const {data, strategy} = values;
  if (!data || !strategy) {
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

  return {...values, data, strategy};
}
