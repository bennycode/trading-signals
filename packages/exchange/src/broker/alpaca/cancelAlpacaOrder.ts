import {SimplifiedHttpError} from '../../util/SimplifiedHttpError.js';
import type {AlpacaAPI} from './api/AlpacaAPI.js';

/**
 * Alpaca rejects to cancel already filled orders with:
 *
 * status: 422 Unprocessable Entity
 * body: {"code":42210000,"message":"order is already in \"filled\" state"}
 */
function isAlreadyFilledOrder(error: unknown) {
  if (!(error instanceof SimplifiedHttpError) || error.status !== 422) {
    return false;
  }
  const data = error.data;
  return !!data && typeof data === 'object' && 'code' in data && data.code === 42210000;
}

/** An order that filled first needs no cancelling, so that refusal is not an error. */
export async function cancelAlpacaOrder(api: AlpacaAPI, orderId: string): Promise<void> {
  try {
    await api.deleteOrder(orderId);
  } catch (error) {
    if (!isAlreadyFilledOrder(error)) {
      throw error;
    }
  }
}
