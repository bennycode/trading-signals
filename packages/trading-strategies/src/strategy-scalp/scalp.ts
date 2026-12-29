import Big from 'big.js';
import {z} from 'zod';
import {OrderType} from '@typedtrader/exchange';
import type {Candle, FeeRate} from '@typedtrader/exchange';
import {EMA, ER} from 'trading-signals';
import {defineStrategy, every, fromHistory, ProtectionSchema, required, protection} from '../engine/index.js';
import type {ExitFacts, PositionFacts} from '../engine/types.js';
import {MarketType} from '../strategy/MarketType.js';
import {positiveNumberString} from '../util/validators.js';
import {suggestScalpOffset} from './suggestScalpOffset.js';

export const ScalpSchema = ProtectionSchema.safeExtend({
  /** Period of the moving average the first entry waits to be above. */
  emaPeriod: z.number().int().positive().default(5),
  /**
   * What a round trip earns per unit after fees: the position is offered back at the price that
   * leaves this much once both legs are paid for, and re-bought at the exit fill minus it. The sell
   * leg measures from the cost per unit rather than from the fill price, because a fee charged in
   * the base asset leaves fewer units than were paid for and this leg has to clear what they cost.
   *
   * Omit it to have one derived from how far the instrument actually moves in a day.
   */
  offset: positiveNumberString.optional(),
});

export type ScalpConfig = z.input<typeof ScalpSchema>;
type Settings = z.output<typeof ScalpSchema>;

/**
 * Days of daily bars the offset and the trend check are derived from. Enough that market holidays
 * and shortened weeks cannot leave either of them short of data.
 */
const HISTORY_DAYS = 30;

/** One-minute bars the moving average is warmed with, which covers a generous `emaPeriod`. */
const EMA_WARM_UP_BARS = 300;

/** Bars both the Efficiency Ratio and the ATR behind the offset need before they mean anything. */
const MINIMUM_BARS = 14;

/**
 * Efficiency Ratio above which the instrument is trending rather than ranging. Scalping a trend
 * means selling a position that keeps going up, or re-buying one that keeps going down.
 */
export const ER_THRESHOLD = 0.4;

function isRangeBound(candles: Candle[]): boolean {
  const er = new ER(candles.length);

  for (const candle of candles) {
    er.add({close: parseFloat(candle.close), high: parseFloat(candle.high), low: parseFloat(candle.low)});
  }

  return er.getResultOrThrow() < ER_THRESHOLD;
}

/**
 * The distance both legs are priced off, or `undefined` when this instrument should not be
 * scalped at all — which is also what every rule reading it needs, since a rule cannot read an
 * absent fact and therefore never fires.
 */
function scalpOffset(candles: Candle[], config: Settings): Big | undefined {
  if (candles.length < MINIMUM_BARS) {
    /*
     * Without enough history there is nothing to judge the instrument on. A configured offset is
     * still the user's to use; a derived one would be guesswork.
     */
    return config.offset === undefined ? undefined : new Big(config.offset);
  }

  if (!isRangeBound(candles)) {
    return undefined;
  }

  return config.offset === undefined ? suggestScalpOffset(candles, MINIMUM_BARS) : new Big(config.offset);
}

/**
 * Both legs are priced off the offset, so an entry made without one would leave a position no
 * rule could close. Reading the offset is what refuses that entry: a strategy that decided
 * against scalping this instrument has no offset to read, and a rule cannot fire on a fact it
 * cannot read.
 */
function canScalp(facts: {offset: Big}): boolean {
  return facts.offset.gt(0);
}

/**
 * The fee is taken from the broker's rates rather than from the entry's fill, because not every
 * broker reports it there, and some bill it in another currency than the price is in.
 */
function sellPrice(facts: {
  feeRates: FeeRate;
  lastExit: ExitFacts | null;
  offset: Big;
  position: PositionFacts | null;
}): Big {
  const {feeRates, lastExit, offset, position} = facts;
  const conversion = feeRates.CURRENCY_CONVERSION_FEE ?? 0;
  // Only the first entry is a market order; every later one waits at a limit below the last exit.
  const entryRate = feeRates[lastExit === null ? OrderType.MARKET : OrderType.LIMIT].plus(conversion);
  const exitRate = feeRates[OrderType.LIMIT].plus(conversion);
  const paid = required(position, 'position').entryPrice.mul(entryRate.plus(1));
  return paid.plus(offset).div(new Big(1).minus(exitRate));
}

/**
 * Takes the same small bite over and over: enters once price is above its moving average, offers
 * the position back at what it cost per unit plus an offset and the fees of both legs, and on the
 * way down re-buys at the exit fill minus the same offset. The offset is therefore the margin per
 * round trip.
 *
 * It only runs where that works. A trending instrument is refused outright, because there the
 * strategy sells a position that keeps rising and buys one that keeps falling.
 */
export const Scalp = defineStrategy(ScalpSchema)({
  indicators: {
    /*
     * Warmed from history, so the first entry can be judged on the first candle of a session
     * rather than after the average has sat through its own period. The count covers any period
     * a user is likely to set, and an average given fewer bars than that simply reads from them.
     */
    ema: every('1m', config => new EMA(config.emaPeriod), EMA_WARM_UP_BARS),
    offset: fromHistory(HISTORY_DAYS, '1d', scalpOffset),
  },
  long: {
    close: [
      ...protection<Settings>(),
      {
        /*
         * Priced off what the position cost per unit held rather than off the fill price: a fee
         * taken in the base asset leaves fewer units than were paid for, and this leg has to clear
         * what they cost to be worth selling.
         */
        because: ({offset, position}) =>
          `Scalp sell: cost ${required(position, 'position').entryPrice.toFixed(2)} + offset ${offset.toFixed(2)} + fees`,
        limit: sellPrice,
        quantity: 'all',
        when: ({position}) => position !== null,
      },
    ],
    open: [
      {
        because: ({close, config, ema}) =>
          `Entry: price ${close.toFixed(2)} above EMA(${config.emaPeriod}) ${ema.toFixed(2)}`,
        spend: 'all',
        when: facts => facts.lastExit === null && canScalp(facts) && facts.close > facts.ema,
      },
      {
        because: ({lastExit, offset}) =>
          `Scalp buy: fill ${required(lastExit, 'last exit').price.toFixed(2)} - offset ${offset.toFixed(2)}`,
        limit: ({lastExit, offset}) => required(lastExit, 'last exit').price.minus(offset),
        spend: 'all',
        /*
         * Phased on the last exit rather than on the entry count, because a position this strategy
         * adopted rather than opened leaves no entry behind: counting entries would send it back
         * to the EMA rule, which buys at market instead of waiting an offset below the exit.
         */
        when: ({lastExit}) => lastExit !== null,
      },
    ],
  },
  markets: [MarketType.RANGING],
  name: '@typedtrader/strategy-scalp',
});
