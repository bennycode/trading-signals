import Big from 'big.js';
import {Argument, Command, CommanderError, InvalidArgumentError, Option} from 'commander';
import {parse} from 'ms';
import {DEFAULT_ATR_TRAIL_MULTIPLE} from 'trading-strategies';
import {BROKERS, type BrokerKey} from './cliBroker.js';
import {DEFAULT_STOP_LIMIT_ATR_MULTIPLE} from './cliStop.js';
import {CalendarDaySchema, type CalendarDay} from './cliHealth.js';

interface Options {
  all?: boolean;
  benchmark?: string;
  broker: BrokerKey;
  count?: number;
  counter?: string;
  date?: CalendarDay;
  dryRun?: boolean;
  interval?: number;
  limit?: string;
  stopLimitAtr?: string;
  live?: boolean;
  poll?: number;
  stopAtr?: string;
  table?: boolean;
  take?: number;
  timeout?: number;
}

function brokerName(value: string): BrokerKey {
  const key = value.toLowerCase();
  if (key === 'alpaca' || key === 'ibkr' || key === 'trading212') {
    return key;
  }
  throw new InvalidArgumentError('Choose alpaca, ibkr or trading212.');
}

function positiveInt(value: string): number {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number <= 0) {
    throw new InvalidArgumentError('Use a positive integer.');
  }
  return number;
}

function positiveDuration(value: string): number {
  const duration = parse(value);
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new InvalidArgumentError('Use a positive duration, e.g. 1m or 5s.');
  }
  return duration;
}

/**
 * A calendar day, which is as precise as a daily card can be read: the bar of that session is the
 * last one on it, whatever hour the broker stamps the bar with.
 */
function calendarDay(value: string): CalendarDay {
  const day = CalendarDaySchema.safeParse(value);

  if (!day.success) {
    throw new InvalidArgumentError('Use a calendar day, e.g. 2026-11-20.');
  }

  return day.data;
}

function positiveDecimal(value: string): string {
  try {
    if (new Big(value).gt(0)) {
      return value;
    }
  } catch {
    // Report the CLI argument rather than big.js internals.
  }
  throw new InvalidArgumentError('Use a positive decimal.');
}

/**
 * Zero is a distance somebody may mean. It puts a stop's limit on the trigger itself, which refuses
 * every fill below it: the triggered order sells at the trigger or does not sell at all.
 */
function unsignedDecimal(value: string): string {
  try {
    if (new Big(value).gte(0)) {
      return value;
    }
  } catch {
    // Report the CLI argument rather than big.js internals.
  }
  throw new InvalidArgumentError('Use zero or a positive decimal.');
}

function invocation(command: Command) {
  const values = command.optsWithGlobals<Options>();
  if (values.counter !== undefined && !values.counter.trim()) {
    throw new InvalidArgumentError('--counter must not be blank.');
  }
  if (values.benchmark !== undefined && !values.benchmark.trim()) {
    throw new InvalidArgumentError('--benchmark must not be blank.');
  }
  const processedArgs: unknown[] = command.processedArgs;
  const args = processedArgs.filter((arg): arg is string => typeof arg === 'string');
  if (args.some(arg => !arg.trim())) {
    throw new Error('Arguments must not be blank.');
  }
  if (command.name() === 'cancel' && Boolean(values.all) === Boolean(args[1])) {
    throw new Error('Supply exactly one of <orderId> or --all.');
  }
  return {
    args,
    command: command.name(),
    count: values.count ?? 10,
    interval: values.interval ?? parse('1m'),
    key: values.broker,
    poll: values.poll ?? BROKERS[values.broker].pollInterval,
    take: values.take ?? Infinity,
    timeout: values.timeout ?? parse('5m'),
    values,
  };
}

/** Parse one command, or generate its help, before constructing a broker. */
export function parseCliArgs(argv: string[]) {
  let result: ReturnType<typeof invocation> | undefined;
  let help = '';
  const program = new Command('exchange-cli')
    .description('JSON access to trading brokers (paper trading by default).')
    .requiredOption('--broker <name>', 'alpaca, ibkr or trading212', brokerName)
    .option('--live', 'Use live credentials and trading')
    .option('--counter <currency>', 'Skip currency lookup (Alpaca defaults to USD)')
    .configureHelp({showGlobalOptions: true})
    .configureOutput({
      writeErr: () => {},
      writeOut: text => {
        help += text;
      },
    })
    .addHelpText(
      'after',
      "\nCredentials: <BROKER>_PAPER_API_KEY and <BROKER>_PAPER_API_SECRET; use LIVE with --live.\nIBKR has no API keys and needs its Client Portal Gateway running: it reads IBKR_PAPER_USERNAME\nand IBKR_PAPER_PASSWORD (IBKR_LIVE_* with --live, or IBKR_USERNAME/IBKR_PASSWORD for either),\nand its paper account has its own username, so the gateway must be logged in as that user.\nSet them in the environment or with Node's --env-file option.\nMarket data requires Alpaca or IBKR. Results are JSON; failures go to stderr with exit code 1."
    )
    .exitOverride();
  const command = (signature: string, description: string) => {
    const cmd = program.command(signature).description(description);
    cmd.action(() => {
      result = invocation(cmd);
    });
    return cmd;
  };

  command('verify', 'Check credentials');
  command('balances', 'List cash and positions');
  command('instruments <query>', 'Search equities by ticker, name, or ISIN');
  command('quote <ticker>', 'Latest candle close (not a bid/ask quote)');
  command('rules <ticker>', 'Trading rules');
  command('orders <ticker>', 'Open orders');
  command('fills <ticker>', 'Order fills');
  for (const side of ['buy', 'sell']) {
    const order = command(`${side} <ticker>`, 'Place a market or limit order')
      .addArgument(new Argument('<quantity>', 'Positive quantity').argParser(positiveDecimal))
      .option('--limit <price>', 'Limit price', positiveDecimal)
      .option('--dry-run', 'Check trading rules and estimate fees');

    if (side !== 'buy') {
      continue;
    }

    /*
     * Asking for a protective stop also asks the command to wait for the fill, because the stop is
     * anchored to the price actually paid rather than to the price at the time of the order.
     */
    order
      .addOption(
        /*
         * The multiple is optional so the flag alone asks for the house default, but the flag is
         * still required: a buy without it places no stop, because the CLI should not decide on its
         * own that an order needs protecting.
         */
        new Option('--stop-atr [multiple]', 'Place a protective stop this many average ranges below the fill')
          .argParser(positiveDecimal)
          .preset(`${DEFAULT_ATR_TRAIL_MULTIPLE}`)
      )
      .addOption(
        new Option('--stop-limit-atr <multiple>', 'Average ranges between the stop and the limit it fills at')
          .argParser(unsignedDecimal)
          .default(DEFAULT_STOP_LIMIT_ATR_MULTIPLE)
      )
      .addOption(
        new Option('--timeout <duration>', 'How long to wait for the fill the stop anchors to')
          .argParser(positiveDuration)
          .default(parse('5m'), '5m')
      )
      .option('--poll <duration>', 'Fill poll interval (default: broker rate limit)', positiveDuration);
  }
  command('wait <ticker> <orderId>', 'Wait for a fill or for the order to close')
    .addOption(
      new Option('--timeout <duration>', 'Wait deadline; does not cancel the order')
        .argParser(positiveDuration)
        .default(parse('5m'), '5m')
    )
    .option('--poll <duration>', 'Poll interval (default: broker rate limit)', positiveDuration);
  command(
    'trail <ticker>',
    "Move the ticker's resting stop up to a multiple of the average range below the latest high"
  )
    .addOption(
      new Option('--stop-atr <multiple>', 'Average ranges between the latest high and the stop')
        .argParser(positiveDecimal)
        .default(`${DEFAULT_ATR_TRAIL_MULTIPLE}`)
    )
    .addOption(
      /*
       * The triggered order is a limit rather than a market order, so it needs a worst acceptable
       * price. Half a range below the trigger clears ordinary slippage while still refusing the
       * fills a gap through the stop would otherwise take.
       */
      new Option('--stop-limit-atr <multiple>', 'Average ranges between the stop and the limit it fills at')
        .argParser(unsignedDecimal)
        .default(DEFAULT_STOP_LIMIT_ATR_MULTIPLE)
    )
    .option('--dry-run', 'Report the move without replacing the order');
  command('cancel <ticker> [orderId]', 'Cancel one order, or all with --all').option(
    '--all',
    'Cancel every open order for the ticker'
  );
  command('candles <ticker>', 'Recent candles')
    .addOption(
      new Option('--interval <duration>', 'Candle interval').argParser(positiveDuration).default(parse('1m'), '1m')
    )
    .option('--count <n>', 'Number of candles', positiveInt, 10);
  command('health <ticker>', 'Score chart health on daily bars, from 100 (nothing against it) down to 0')
    .option('--benchmark <ticker>', 'Index or sector proxy for the relative strength check')
    .option('--date <YYYY-MM-DD>', 'Read the card as of this day (UTC) instead of the newest bar', calendarDay)
    .option('--table', 'Print the card for a reader instead of JSON')
    .option('--count <n>', 'Candles to request; the card warms up over the slowest indicator', positiveInt, 120);
  command('watch-candles <ticker>', 'Stream candles as NDJSON')
    .addOption(
      new Option('--interval <duration>', 'Candle interval').argParser(positiveDuration).default(parse('1m'), '1m')
    )
    .option('--take <n>', 'Stop after n events (default: until Ctrl-C)', positiveInt);
  command('watch-orders', 'Stream fills as NDJSON').option(
    '--take <n>',
    'Stop after n events (default: until Ctrl-C)',
    positiveInt
  );
  command('time', 'Broker time');
  command('smoke <ticker>', 'Run every read-only call against one instrument; places no orders').addOption(
    new Option('--interval <duration>', 'Candle interval for the market-data checks')
      .argParser(positiveDuration)
      .default(parse('1d'), '1d')
  );

  try {
    program.parse(argv.length ? argv : ['--help'], {from: 'user'});
  } catch (error) {
    if (!(error instanceof CommanderError) || error.exitCode !== 0) {
      throw error;
    }
  }
  return result ?? {help};
}
