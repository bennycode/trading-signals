import {Command, CommanderError, Option} from 'commander';
import {parse} from 'ms';
import {brokerName, positiveDuration, positiveInt} from './argumentParsers.js';
import {invocation} from './cliInvocation.js';
import {registerCandleCommands} from './candleCommands.js';
import {registerOrderCommands} from './orderCommands.js';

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
  registerOrderCommands(command);
  command('cancel <ticker> [orderId]', 'Cancel one order, or all with --all').option(
    '--all',
    'Cancel every open order for the ticker'
  );
  registerCandleCommands(command);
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
