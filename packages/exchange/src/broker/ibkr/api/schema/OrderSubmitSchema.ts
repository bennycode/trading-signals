import {z} from 'zod';

export const IbkrOrderSubmitSuccessSchema = z.looseObject({
  order_id: z.string(),
  order_status: z.string().nullish(),
});

/**
 * Not an error: IBKR asks the caller to confirm a warning (market hours, size, and so on) before
 * the order is accepted. Answering it at `/iserver/reply/{replyId}` continues the submission.
 */
export const IbkrOrderReplyMessageSchema = z.looseObject({
  id: z.string(),
  isSuppressed: z.boolean().nullish(),
  message: z.array(z.string()).nullish(),
});

export const IbkrOrderSubmitErrorSchema = z.looseObject({
  error: z.string(),
});

const IbkrOrderSubmitEntrySchema = z.union([
  IbkrOrderSubmitSuccessSchema,
  IbkrOrderReplyMessageSchema,
  IbkrOrderSubmitErrorSchema,
]);

/**
 * A submission answers with any of these shapes under HTTP 200, so the caller discriminates on
 * the fields rather than on the status code.
 *
 * A bare object counts as one entry. IBKR wraps a success or a prompt in an array but answers a
 * rejection with the object alone, and refusing to read that turned every rejected order into an
 * `AmbiguousOrderError` — telling the caller to go and look up an order the venue had plainly
 * refused, with the reason it gave discarded.
 */
function isEntryList(value: unknown): value is readonly unknown[] {
  return Array.isArray(value);
}

const toOrderSubmitEntries = (value: unknown): readonly unknown[] => (isEntryList(value) ? value : [value]);

export const IbkrOrderSubmitResponseSchema = z.preprocess(
  toOrderSubmitEntries,
  z.array(IbkrOrderSubmitEntrySchema).min(1)
);

export function isIbkrOrderSubmitSuccess(value: unknown): value is z.infer<typeof IbkrOrderSubmitSuccessSchema> {
  return typeof value === 'object' && value !== null && 'order_id' in value;
}

export function isIbkrOrderReplyMessage(value: unknown): value is z.infer<typeof IbkrOrderReplyMessageSchema> {
  return typeof value === 'object' && value !== null && 'id' in value && 'message' in value;
}

export function isIbkrOrderSubmitError(value: unknown): value is z.infer<typeof IbkrOrderSubmitErrorSchema> {
  return typeof value === 'object' && value !== null && 'error' in value;
}

export type IbkrOrderSubmitResponse = z.infer<typeof IbkrOrderSubmitResponseSchema>;
