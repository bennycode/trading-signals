import {z} from 'zod';
import {parse} from 'ms';
import {OrderSide} from '../broker/orderEnums.js';
import {TradingPair} from '../broker/TradingPair.js';

/** A pair the way it is written in JSON, read into a {@link TradingPair}. */
export const PairSchema = z
  .string()
  .regex(/^[^/\s]+\/[^/\s]+$/, 'Use BASE/COUNTER, e.g. NET/USD.')
  .transform(pair => TradingPair.fromString(pair, '/'));

/** A string, so that no digit is lost on the way to the broker. */
const PositiveDecimalSchema = z
  .string()
  .regex(/^\d+(\.\d+)?$/, 'Use a positive decimal in quotes, e.g. "1.5".')
  .refine(value => /[1-9]/.test(value), 'Use a number greater than zero.');

const DurationSchema = z.string().transform((value, context) => {
  const duration = parse(value);
  if (!Number.isFinite(duration) || duration <= 0) {
    context.addIssue({code: 'custom', message: 'Use a positive duration, e.g. "1h".'});
    return z.NEVER;
  }
  return duration;
});

/**
 * What a program can ask of a broker, written as JSON. It names neither an account nor credentials:
 * whoever runs the action picks the broker. Unknown keys are refused, because a misspelled `dryRun`
 * would otherwise place the order it was meant to preview.
 */
export const BrokerActionSchema = z.discriminatedUnion('action', [
  z.strictObject({action: z.literal('balances')}),
  z.strictObject({action: z.literal('holdings')}),
  z.strictObject({action: z.literal('quote'), pair: PairSchema}),
  z.strictObject({
    action: z.literal('candles'),
    count: z.int().positive().default(10),
    interval: DurationSchema.prefault('1m'),
    pair: PairSchema,
  }),
  /** Without a pair, the open orders of the whole account. */
  z.strictObject({action: z.literal('orders'), pair: PairSchema.optional()}),
  z.strictObject({
    action: z.literal('order.place'),
    dryRun: z.boolean().optional(),
    /** Left out for a market order. */
    limit: PositiveDecimalSchema.optional(),
    pair: PairSchema,
    side: z.enum(OrderSide),
    size: PositiveDecimalSchema,
  }),
  z.strictObject({action: z.literal('order.cancel'), orderId: z.string().min(1), pair: PairSchema}),
]);

/** An action as it is written in JSON. */
export type BrokerActionJSON = z.input<typeof BrokerActionSchema>;

/** An action as it is run, its pair and interval read. */
export type BrokerAction = z.output<typeof BrokerActionSchema>;
