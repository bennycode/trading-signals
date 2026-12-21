import Big from 'big.js';
import {
  OrderSide,
  OrderType,
  TradingPair,
  getFilledBaseAmount,
  getGicsSector,
  type PendingStopLimitOrder,
  type PendingStopOrder,
} from '@typedtrader/exchange';
import {DEFAULT_ATR_TRAIL_MULTIPLE, classifyAtrMultiple} from 'trading-strategies';
import {DEFAULT_STOP_LIMIT_ATR_MULTIPLE, planStop, planTrail, previewDistance, readTrueRange} from './cliStop.js';
import {BROKERS, createCliBroker, type Instrument} from './cliBroker.js';
import {formatHealthReport, scoreChartHealth} from './cliHealth.js';
import {placeCliOrder, waitForOrder} from './cliOrders.js';
import {runSmokeChecks} from './cliSmoke.js';
import {parseCliArgs} from './parseCliArgs.js';
import {streamEvents} from './streamEvents.js';

export interface CliDeps {
  createBroker: typeof createCliBroker;
  env: NodeJS.ProcessEnv;
  writeEvent: (line: string) => void;
}

type CliResult = {text: string} | {code?: number; json: unknown};

/** A positional argument the command cannot run without, so its absence is a usage error. */
function argument(args: readonly string[], index: number, what: string): string {
  const value = args[index];
  if (value === undefined) {
    throw new Error(`Missing ${what}. Run with --help to see the command's arguments.`);
  }
  return value;
}

/** Dispatch one command and always release its broker; the executable owns process I/O. */
export async function runCli(argv: string[], overrides: Partial<CliDeps> = {}): Promise<CliResult> {
  const invocation = parseCliArgs(argv);
  if ('help' in invocation) {
    return {text: invocation.help};
  }
  const {args, command, count, interval, key, poll, take, timeout, values} = invocation;
  const {broker, listInstruments} = (overrides.createBroker ?? createCliBroker)(
    key,
    values.live ?? false,
    overrides.env ?? process.env
  );
  const write = overrides.writeEvent ?? (line => process.stdout.write(`${line}\n`));
  try {
    switch (command) {
      case 'verify':
        await broker.verifyCredentials();
        return {json: {broker: BROKERS[key].id, environment: values.live ? 'live' : 'paper', ok: true}};
      case 'balances':
        return {json: await broker.listBalances()};
      case 'time':
        return {json: {time: await broker.getTime()}};
      case 'instruments': {
        const search = argument(args, 0, 'search query');
        const query = search.toLowerCase();
        return {
          json: (await listInstruments(search)).filter(instrument =>
            [instrument.ticker, instrument.symbol ?? '', instrument.name, instrument.isin ?? ''].some(field =>
              field.toLowerCase().includes(query)
            )
          ),
        };
      }
      case 'watch-orders':
        return {
          json: await streamEvents(
            broker,
            () => broker.watchOrders(),
            topic => broker.unwatchOrders(topic),
            take,
            write
          ),
        };
    }

    const ticker = argument(args, 0, 'ticker');
    const counter =
      values.counter ??
      /*
       * Only Trading212 needs the lookup: it lists instruments across European venues in their
       * own currencies. Alpaca and IBKR are US equities here, which quote in USD, and `--counter`
       * covers anything that is not.
       */
      (key === 'trading212' ? currencyOf(await listInstruments(), ticker) : 'USD');
    if (!counter?.trim()) {
      throw new Error(`Cannot resolve currency for "${ticker}". Use instruments <query> or --counter <currency>.`);
    }
    const pair = new TradingPair(ticker, counter);
    switch (command) {
      case 'quote': {
        const candle = await broker.getLatestCandle(pair, broker.getSmallestInterval());
        return {json: {base: pair.base, counter: pair.counter, price: candle.close, time: candle.openTimeInISO}};
      }
      case 'candles':
        return {json: await broker.getRecentCandles(pair, count, interval)};
      case 'health': {
        /*
         * Left unnamed, an S&P 500 member is measured against the SPDR fund of its GICS sector. Those
         * funds trade in USD, so a listing in another currency stays without a benchmark. The lookup
         * goes by market symbol, so a broker's own name for the stock finds its sector too.
         */
        const benchmark =
          values.benchmark ??
          (counter === 'USD' ? getGicsSector((await broker.toSymbolPair(pair)).base)?.etf : undefined);
        const report = await scoreChartHealth(broker, pair, {
          asOf: values.date,
          benchmark: benchmark === undefined ? undefined : new TradingPair(benchmark, counter),
          count,
        });
        return values.table
          ? {text: formatHealthReport(pair.base, report, benchmark)}
          : {json: {...report, benchmark: benchmark ?? null}};
      }
      case 'rules':
        return {json: await broker.getTradingRules(pair)};
      case 'orders':
        return {json: await broker.getOpenOrders(pair)};
      case 'fills':
        return {json: await broker.getFills(pair)};
      case 'buy':
      case 'sell': {
        const request = {
          dryRun: values.dryRun,
          limit: values.limit,
          side: command === 'buy' ? OrderSide.BUY : OrderSide.SELL,
          size: argument(args, 1, 'order size'),
        };
        const atrMultiple = command === 'buy' ? values.stopAtr : undefined;

        if (atrMultiple === undefined) {
          return {json: await placeCliOrder(broker, pair, request)};
        }

        /*
         * Asked before the order rather than after it, because the outcome to avoid is a filled
         * position whose protective exit then turns out to be unplaceable.
         */
        if (!broker.supportsStopLimitOrders) {
          throw new Error(
            `${BROKERS[key].id} cannot place a protective stop yet. Omit --stop-atr and place the stop yourself.`
          );
        }

        if (values.dryRun) {
          // The preview's own rule checks come first, so a rejected order says why it was rejected.
          const preview = await placeCliOrder(broker, pair, request);
          const planned = await readTrueRange(broker, pair);

          return {
            json: {
              ...preview,
              plannedStop: {
                atr: planned.atr,
                atrMultiple,
                atrPercent: planned.atrPercent,
                distancePercent: previewDistance(atrMultiple, planned.atrPercent),
                room: classifyAtrMultiple(Number(atrMultiple)),
              },
            },
          };
        }

        const trueRange = await readTrueRange(broker, pair);
        const order = await placeCliOrder(broker, pair, request);

        if (!('id' in order)) {
          throw new Error('The order was previewed rather than placed, so there is nothing to protect.');
        }

        const {fill} = await waitForOrder(broker, pair, order.id, timeout, poll);
        const placement = planStop({
          anchorPrice: new Big(fill.price),
          atr: trueRange.atr,
          atrMultiple,
          atrPercent: trueRange.atrPercent,
          increment: (await broker.getTradingRules(pair)).counter_increment,
          priorClose: trueRange.priorClose,
          stopLimitAtrMultiple: values.stopLimitAtr ?? DEFAULT_STOP_LIMIT_ATR_MULTIPLE,
        });
        const stop = await broker.placeStopLimitOrder(pair, {
          price: placement.limitPrice,
          side: OrderSide.SELL,
          size: getFilledBaseAmount(fill).toString(),
          stopPrice: placement.stopPrice,
        });

        return {json: {fill, order, stop: {...placement, orderId: stop.id, stopPrice: stop.stopPrice}}};
      }
      case 'trail': {
        // A move always re-places the stop as a stop-limit.
        if (!broker.supportsStopLimitOrders) {
          throw new Error(`${BROKERS[key].id} cannot place a protective stop yet, so it cannot move one either.`);
        }

        const resting = (await broker.getOpenOrders(pair)).filter(
          (order): order is PendingStopLimitOrder | PendingStopOrder =>
            order.type === OrderType.STOP || order.type === OrderType.STOP_LIMIT
        );
        /*
         * Which of several stops a trail should move is a question only the holder can answer, and
         * guessing it either moves the wrong one or leaves part of the position behind.
         */
        const stop = resting.length === 1 ? resting[0] : undefined;

        if (stop === undefined) {
          throw new Error(
            `"${pair.base}" has ${resting.length} resting stops, and a trail needs exactly one to move. Cancel the ones that should not move first.`
          );
        }

        const trueRange = await readTrueRange(broker, pair);
        const move = planTrail({
          atr: trueRange.atr,
          atrMultiple: values.stopAtr ?? `${DEFAULT_ATR_TRAIL_MULTIPLE}`,
          increment: (await broker.getTradingRules(pair)).counter_increment,
          latestHigh: trueRange.latestHigh,
          price: trueRange.priorClose,
          restingLimitPrice: stop.type === OrderType.STOP_LIMIT ? stop.price : undefined,
          restingStopPrice: stop.stopPrice,
          stopLimitAtrMultiple: values.stopLimitAtr ?? DEFAULT_STOP_LIMIT_ATR_MULTIPLE,
        });

        if (move === null || values.dryRun) {
          return {json: {moved: false, orderId: stop.id, plannedTrail: move, stopPrice: stop.stopPrice}};
        }

        const replacement = await broker.replaceStopOrder(pair, stop, {
          price: move.limitPrice,
          stopPrice: move.stopPrice,
        });

        /*
         * The size comes from the replacement rather than the plan, which is what a venue that caps
         * the decimals of a quantity actually accepted.
         */
        return {json: {moved: true, ...move, orderId: replacement.id, size: replacement.size}};
      }
      case 'cancel':
        if (values.all) {
          return {json: {cancelled: await broker.cancelOpenOrders(pair)}};
        }
        await broker.cancelOrderById(pair, argument(args, 1, 'order id'));
        return {json: {cancelled: [argument(args, 1, 'order id')]}};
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
            write
          ),
        };
      default:
        throw new Error(`Unknown command "${command}".`);
    }
  } finally {
    broker.disconnect();
  }
}

/**
 * The currency of an instrument named by its Trading212 ticker, or by its symbol, where the US listing
 * wins as it does when the broker translates the symbol. `--counter` picks any other listing, and has
 * to where a symbol is listed several times abroad only.
 */
function currencyOf(instruments: readonly Instrument[], name: string) {
  const bySymbol = instruments.filter(instrument => instrument.symbol === name);
  const found =
    instruments.find(instrument => instrument.ticker === name) ??
    bySymbol.find(instrument => instrument.ticker.endsWith('_US_EQ')) ??
    // Several listings abroad and none in the US: which one is meant is the user's to say, with --counter.
    (bySymbol.length === 1 ? bySymbol[0] : undefined);
  return found?.currency;
}
