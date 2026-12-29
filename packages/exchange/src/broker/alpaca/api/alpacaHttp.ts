import axios from 'axios';
import axiosRetry from 'axios-retry';
import {ms} from 'ms';
import {simplifyError} from '../../../util/simplifyError.js';
import {SimplifiedHttpError} from '../../../util/SimplifiedHttpError.js';
import {shouldRetryAlpacaRequest} from './shouldRetryAlpacaRequest.js';

export function createAlpacaClient(baseURL: string, credentials: {apiKey: string; apiSecret: string}) {
  const client = axios.create({
    baseURL,
    headers: {
      'APCA-API-KEY-ID': credentials.apiKey,
      'APCA-API-SECRET-KEY': credentials.apiSecret,
    },
  });
  axiosRetry(client, {
    retries: 20,
    retryCondition: shouldRetryAlpacaRequest,
    retryDelay: retryCount => retryCount * ms('1s'),
  });
  simplifyError(client);
  return client;
}

/** For a lookup, where Alpaca's 404 is an answer rather than a failure. */
export async function undefinedWhenMissing<T>(request: Promise<T>): Promise<T | undefined> {
  try {
    return await request;
  } catch (error) {
    if (error instanceof SimplifiedHttpError && error.status === 404) {
      return undefined;
    }
    throw error;
  }
}
