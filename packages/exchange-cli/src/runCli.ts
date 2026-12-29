import {TradingPair, runBrokerAction} from '@typedtrader/exchange';
import {BROKERS, createCliBroker} from './cliBroker.js';
import {waitForOrder} from './cliOrders.js';
import {runSmokeChecks} from './cliSmoke.js';
import {placeOrder} from './placeOrder.js';
import {readHealth} from './readHealth.js';
import {trailStop} from './trailStop.js';
import {argument} from './commandArguments.js';
import {searchInstruments} from './searchInstruments.js';
import {resolveCounter} from './resolveCounter.js';
import {parseCliArgs} from './parseCliArgs.js';
import {streamEvents} from './streamEvents.js';

export interface CliDeps {
  createBroker: typeof createCliBroker;
  env: NodeJS.ProcessEnv;
  writeEvent: (line: string) => void;
}

export type CliResult = {text: string} | {code?: number; json: unknown};

/** Dispatch one command and always release its broker; the executable owns process I/O. */
export async function runCli(
  argv: string[],
  {
    createBroker = createCliBroker,
    env = process.env,
    writeEvent = line => process.stdout.write(`${line}\n`),
  }: Partial<CliDeps> = {}
): Promise<CliResult> {
  const invocation = parseCliArgs(argv);
  if ('help' in invocation) {
    return {text: invocation.help};
  }
  const {args, command, count, interval, key, poll, take, timeout, values} = invocation;
  const {broker, listInstruments} = createBroker(key, values.live ?? false, env);
  try {
    switch (command) {
      case 'verify':
        await broker.verifyCredentials();
        return {json: {broker: BROKERS[key].id, environment: values.live ? 'live' : 'paper', ok: true}};
      case 'balances':
        return {json: await runBrokerAction(broker, {action: 'balances'})};
      case 'time':
        return {json: {time: await broker.getTime()}};
      case 'instruments':
        return {json: await searchInstruments(listInstruments, argument(args, 0, 'search query'))};
      case 'watch-orders':
        return {
          json: await streamEvents(
            broker,
            () => broker.watchOrders(),
            topic => broker.unwatchOrders(topic),
            take,
            writeEvent
          ),
        };
    }

    const ticker = argument(args, 0, 'ticker');
    const counter = await resolveCounter(ticker, {key, listInstruments, requested: values.counter});
    const pair = new TradingPair(ticker, counter);
    switch (command) {
      case 'quote':
        return {json: await runBrokerAction(broker, {action: 'quote', pair})};
      case 'candles':
        return {json: await runBrokerAction(broker, {action: 'candles', count, interval, pair})};
      case 'health':
        return await readHealth(broker, pair, {count, values});
      case 'rules':
        return {json: await broker.getTradingRules(pair)};
      case 'orders':
        return {json: await runBrokerAction(broker, {action: 'orders', pair})};
      case 'fills':
        return {json: await broker.getFills(pair)};
      case 'buy':
      case 'sell':
        return {json: await placeOrder({args, broker, command, key, pair, poll, timeout, values})};
      case 'trail':
        return {json: await trailStop({broker, key, pair, values})};
      case 'cancel':
        if (values.all) {
          return {json: {cancelled: await broker.cancelOpenOrders(pair)}};
        }
        return {
          json: await runBrokerAction(broker, {action: 'order.cancel', orderId: argument(args, 1, 'order id'), pair}),
        };
      case 'wait':
        return {json: await waitForOrder(broker, pair, argument(args, 1, 'order id'), timeout, poll)};
      case 'smoke': {
        const report = await runSmokeChecks(broker, pair, interval);
        // A failing check has to reach a shell's exit code, or a broken integration reads as a pass.
        return {code: report.ok ? 0 : 1, json: report};
      }
      case 'watch-candles':
        return {
          json: await streamEvents(
            broker,
            () => broker.watchCandles(pair, interval, new Date().toISOString()),
            topic => broker.unwatchCandles(topic),
            take,
            writeEvent
          ),
        };
      default:
        throw new Error(`Unknown command "${command}".`);
    }
  } finally {
    broker.disconnect();
  }
}
