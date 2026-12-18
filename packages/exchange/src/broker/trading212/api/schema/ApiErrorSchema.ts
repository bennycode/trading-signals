import {z} from 'zod';

/**
 * The body Trading212 answers a refused order with. `type` names the rule that refused it, which is
 * how a caller tells a refusal it can act on from one it cannot.
 *
 * @see https://docs.trading212.com/api/errors
 */
export const ApiErrorSchema = z.looseObject({
  /** Prose, so it is optional here: a refusal still identifies its rule through `type` without it. */
  detail: z.string().optional(),
  type: z.string(),
});

export type ApiError = z.infer<typeof ApiErrorSchema>;
