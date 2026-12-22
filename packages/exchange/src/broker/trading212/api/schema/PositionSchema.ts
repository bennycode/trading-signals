import {z} from 'zod';

export const PositionSchema = z.looseObject({
  averagePrice: z.number(),
  currentPrice: z.number(),
  fxPpl: z.number().nullable(),
  initialFillDate: z.string(),
  maxBuy: z.number().nullable(),
  maxSell: z.number().nullable(),
  pieQuantity: z.number(),
  ppl: z.number(),
  quantity: z.number(),
  /** The vendor ticker, e.g. "AAPL_US_EQ" */
  ticker: z.string(),
});

export type Position = z.infer<typeof PositionSchema>;

/** A position from `/equity/positions`, which values it in the account currency too. */
export const EquityPositionSchema = z.looseObject({
  currentPrice: z.number(),
  instrument: z.looseObject({currency: z.string(), ticker: z.string()}),
  quantity: z.number(),
  walletImpact: z.looseObject({currency: z.string(), currentValue: z.number(), totalCost: z.number().nullish()}),
});

export type EquityPosition = z.infer<typeof EquityPositionSchema>;
