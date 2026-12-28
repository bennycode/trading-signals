import type {StringValue} from 'ms';
import {ms} from 'ms';
import {writeFile} from 'node:fs/promises';
import {parseArgs} from 'node:util';
import {TradingPair} from '@typedtrader/market-data';
import {getAlpacaClient} from '../getAlpacaClient.js';

const {values} = parseArgs({
  options: {
    base: {default: 'ETH', type: 'string'},
    counter: {default: 'USD', type: 'string'},
    from: {default: '2025-09-11T00:00:00.000Z', type: 'string'},
    interval: {default: '1d', type: 'string'},
    output: {short: 'o', type: 'string'},
    to: {default: '2025-10-20T00:00:00.000Z', type: 'string'},
  },
});

const exchange = getAlpacaClient({
  apiKey: process.env.ALPACA_PAPER_API_KEY ?? '',
  apiSecret: process.env.ALPACA_PAPER_API_SECRET ?? '',
  usePaperTrading: true,
});

const pair = new TradingPair(values.base, values.counter);
if (!values.interval) {
  throw new Error('Missing interval');
}
const interval = ms(values.interval as StringValue);

console.log(`Fetching "${pair.asString('/')}" (${values.interval} candles) from "${values.from}" to "${values.to}"...`);

const candles = await exchange.getCandles(pair, {
  intervalInMillis: interval,
  startTimeFirstCandle: values.from,
  startTimeLastCandle: values.to,
});

console.log(`Received ${candles.length} candles.`);

if (!values.output) {
  throw new Error('Missing output path');
}

await writeFile(values.output, `${JSON.stringify(candles, null, 2)}\n`);
console.log(`Written to "${values.output}"`);

exchange.disconnect();
