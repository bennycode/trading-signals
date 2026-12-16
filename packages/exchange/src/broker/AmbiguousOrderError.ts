import type {AxiosResponse} from 'axios';
import type {z} from 'zod';
import {SimplifiedHttpError} from '../util/SimplifiedHttpError.js';

interface OrderContext {
  clientOrderId?: string | undefined;
  operation: string;
}

/** The venue may have acted on the request. Reconcile it before sending another order. */
export class AmbiguousOrderError extends Error {
  readonly clientOrderId: string | undefined;

  constructor({cause, clientOrderId, operation}: OrderContext & {cause: unknown}) {
    const advice = clientOrderId
      ? `Look it up by client order id ${clientOrderId} before submitting again.`
      : 'Check open orders and fills before submitting again.';
    super(`Unknown outcome for ${operation}. ${advice}`, {cause});
    this.name = 'AmbiguousOrderError';
    this.clientOrderId = clientOrderId;
  }
}

/**
 * Only call after local validation. A lost or unreadable success response and a server error
 * can all follow an accepted order. A client error is a refusal, except for a timeout.
 */
export async function readOrderResponse<T>(
  request: Promise<AxiosResponse<unknown>>,
  schema: z.ZodType<T>,
  context: OrderContext
): Promise<T> {
  try {
    const response = await request;
    return schema.parse(response.data);
  } catch (cause) {
    if (cause instanceof SimplifiedHttpError && cause.status >= 400 && cause.status < 500 && cause.status !== 408) {
      throw cause;
    }
    throw new AmbiguousOrderError({...context, cause});
  }
}
