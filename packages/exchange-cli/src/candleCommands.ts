import {type Command, Option} from 'commander';
import {parse} from 'ms';
import {calendarDay, positiveDuration, positiveInt} from './argumentParsers.js';

/** The commands that read or stream the candles of one instrument. */
export function registerCandleCommands(command: (signature: string, description: string) => Command) {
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
}
