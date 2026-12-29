import type {AxiosError} from 'axios';
import axiosRetry from 'axios-retry';

function hasResponseCode(error: AxiosError): error is AxiosError<{code: number}> {
  const data = error.response?.data;
  return !!data && typeof data === 'object' && 'code' in data && typeof data.code === 'number';
}

/**
 * Alpaca Error Code 40310100 meant the order was forbidden because it would trigger a
 * Pattern Day Trader (PDT) violation. FINRA retired the PDT rule on 2026-06-04 in favour of
 * an intraday margin framework, so this rejection should no longer occur for that reason.
 * The check is kept because Alpaca may still return the code.
 *
 * @see https://alpaca.markets/blog/finra-retires-the-pdt-rule-introducing-alpacas-new-intraday-margin-framework/
 */
function isPatternDayTrader(error: AxiosError) {
  return hasResponseCode(error) && error.response?.data.code === 40310100;
}

/**
 * Alpaca Error Code 40310000 means the account is not allowed to short (you must have
 * $2,000 or more account equity.).
 *
 * @see https://docs.alpaca.markets/us/docs/margin-and-short-selling
 */
function isNotAllowedToShort(error: AxiosError) {
  return hasResponseCode(error) && error.response?.data.code === 40310000;
}

export function shouldRetryAlpacaRequest(error: AxiosError) {
  if (isPatternDayTrader(error)) {
    return false;
  }
  if (isNotAllowedToShort(error)) {
    return false;
  }
  // A network failure alone cannot justify replaying a submission or replacement.
  return axiosRetry.isIdempotentRequestError(error);
}
