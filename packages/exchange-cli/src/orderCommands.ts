import {Argument, type Command, Option} from 'commander';
import {parse} from 'ms';
import {DEFAULT_ATR_TRAIL_MULTIPLE} from 'trading-strategies';
import {positiveDecimal, positiveDuration, unsignedDecimal} from './argumentParsers.js';
import {DEFAULT_STOP_LIMIT_ATR_MULTIPLE} from './cliStop.js';

/** The commands that place an order, wait for it or move its protective stop. */
export function registerOrderCommands(command: (signature: string, description: string) => Command) {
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
       * price. {@link DEFAULT_STOP_LIMIT_ATR_MULTIPLE} says what the default distance buys.
       */
      new Option('--stop-limit-atr <multiple>', 'Average ranges between the stop and the limit it fills at')
        .argParser(unsignedDecimal)
        .default(DEFAULT_STOP_LIMIT_ATR_MULTIPLE)
    )
    .option('--dry-run', 'Report the move without replacing the order');
}
