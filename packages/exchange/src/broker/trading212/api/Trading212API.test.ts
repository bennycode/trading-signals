import {AxiosError, AxiosHeaders, type AxiosAdapter, type AxiosResponse, type InternalAxiosRequestConfig} from 'axios';
import {describe, expect, it} from 'vitest';
import {AmbiguousOrderError} from '../../AmbiguousOrderError.js';
import {Trading212API} from './Trading212API.js';

const PRECISION_REFUSAL = {
  detail: 'invalid quantity precision 4',
  status: 400,
  title: 'Error while placing the order',
  type: '/api-errors/quantity-precision-mismatch',
};

function placedOrder(config: InternalAxiosRequestConfig): AxiosResponse {
  return {
    config,
    data: {id: 61407024929, status: 'NEW', strategy: 'QUANTITY', ticker: 'EUNLd_EQ', type: 'STOP'},
    headers: new AxiosHeaders(),
    status: 200,
    statusText: 'OK',
  };
}

function refusedWith(body: unknown, config: InternalAxiosRequestConfig): AxiosError {
  const response: AxiosResponse = {
    config,
    data: body,
    headers: new AxiosHeaders(),
    status: 400,
    statusText: 'Bad Request',
  };
  return new AxiosError('Request failed with status 400', 'ERR_BAD_REQUEST', config, undefined, response);
}

/**
 * Replaces the HTTP adapter so a placement can be answered without a network, which keeps the real
 * error handling (`simplifyError`, `readOrderResponse`) in the path under test.
 */
function apiAnswering(answers: readonly ((config: InternalAxiosRequestConfig) => AxiosResponse | AxiosError)[]) {
  const api = new Trading212API({apiKey: 'key', apiSecret: 'secret', usePaperTrading: true});
  const sent: unknown[] = [];
  const sentAt: number[] = [];
  const adapter: AxiosAdapter = async config => {
    sent.push(JSON.parse(typeof config.data === 'string' ? config.data : '{}'));
    sentAt.push(Date.now());
    const answer = answers[sent.length - 1]?.(config);
    if (answer === undefined) {
      throw new Error(`No answer for request ${sent.length}`);
    }
    if (answer instanceof AxiosError) {
      throw answer;
    }
    return answer;
  };
  api.defaults.adapter = adapter;
  return {api, sent, sentAt};
}

const stopOrder = {
  quantity: -320.36823859,
  stopPrice: 122.6,
  ticker: 'EUNLd_EQ',
  timeValidity: 'GOOD_TILL_CANCEL',
} as const;

describe('Trading212API', () => {
  describe('order placement', () => {
    it('sends the quantity again at the precision a refusal names', async () => {
      const {api, sent, sentAt} = apiAnswering([
        config => refusedWith(PRECISION_REFUSAL, config),
        config => placedOrder(config),
      ]);

      const order = await api.placeStopOrder(stopOrder);

      expect(
        (sentAt[1] ?? 0) - (sentAt[0] ?? 0),
        'Trading212 allows one order every two seconds, so an immediate retry would be rate-limited instead of placed'
      ).toBeGreaterThanOrEqual(1_900);

      expect(order.id, 'the second attempt is the one that placed the order').toBe(61407024929);
      expect(sent, 'only the quantity changes, so the stop still guards the same position').toEqual([
        {quantity: -320.36823859, stopPrice: 122.6, ticker: 'EUNLd_EQ', timeValidity: 'GOOD_TILL_CANCEL'},
        {quantity: -320.3682, stopPrice: 122.6, ticker: 'EUNLd_EQ', timeValidity: 'GOOD_TILL_CANCEL'},
      ]);
    });

    it('steps a decimal off when the refusal no longer names a precision', async () => {
      const reworded = {...PRECISION_REFUSAL, detail: 'quantity precision is invalid'};
      const {api, sent} = apiAnswering([config => refusedWith(reworded, config), config => placedOrder(config)]);

      await api.placeStopOrder({...stopOrder, quantity: -1.23});

      expect(sent, 'a reworded refusal costs a round trip rather than breaking the retry').toEqual([
        {quantity: -1.23, stopPrice: 122.6, ticker: 'EUNLd_EQ', timeValidity: 'GOOD_TILL_CANCEL'},
        {quantity: -1.2, stopPrice: 122.6, ticker: 'EUNLd_EQ', timeValidity: 'GOOD_TILL_CANCEL'},
      ]);
    });

    it('stops stepping once a reworded refusal has reached whole units', async () => {
      const reworded = {...PRECISION_REFUSAL, detail: 'quantity precision is invalid'};
      const {api, sent} = apiAnswering([
        config => refusedWith(reworded, config),
        config => refusedWith(reworded, config),
      ]);

      await expect(api.placeStopOrder({...stopOrder, quantity: -1.2})).rejects.toThrow('quantity-precision-mismatch');
      expect(sent.length, 'a walk down the decimals ends at whole units rather than at an empty order').toBe(2);
    });

    it('holds an order that follows a refused one until the throttle has passed', async () => {
      const {api, sentAt} = apiAnswering([
        config => refusedWith({detail: 'Price too far', type: '/api-errors/price-too-far'}, config),
        config => placedOrder(config),
      ]);
      await expect(api.placeStopOrder(stopOrder)).rejects.toThrow('price-too-far');

      await api.placeStopOrder({...stopOrder, stopPrice: 120});

      expect(
        (sentAt[1] ?? 0) - (sentAt[0] ?? 0),
        'a stop put back right after its replacement was refused must not be rate-limited'
      ).toBeGreaterThanOrEqual(1_900);
    });

    it('sends nothing again when the venue refused the order for another reason', async () => {
      const {api, sent} = apiAnswering([
        config =>
          refusedWith({detail: 'Selling more equity than owned', type: '/api-errors/selling-equity-not-owned'}, config),
      ]);

      await expect(api.placeStopOrder(stopOrder)).rejects.toThrow('selling-equity-not-owned');
      expect(sent.length, 'a refusal it cannot act on must not become a second order').toBe(1);
    });

    it('sends nothing again when truncating would leave the quantity unchanged', async () => {
      const {api, sent} = apiAnswering([config => refusedWith(PRECISION_REFUSAL, config)]);

      await expect(api.placeStopOrder({...stopOrder, quantity: -320.3682})).rejects.toThrow(
        'quantity-precision-mismatch'
      );
      expect(sent.length, 'repeating an identical order would only be refused again').toBe(1);
    });

    it('sends nothing again when truncating would empty the order', async () => {
      const {api, sent} = apiAnswering([config => refusedWith(PRECISION_REFUSAL, config)]);

      await expect(api.placeStopOrder({...stopOrder, quantity: -0.00001})).rejects.toThrow(
        'quantity-precision-mismatch'
      );
      expect(sent.length, 'a quantity of zero would guard nothing').toBe(1);
    });

    it('leaves an unknown outcome for reconciliation instead of placing a second order', async () => {
      let attempts = 0;
      const {api} = apiAnswering([]);
      api.defaults.adapter = async config => {
        attempts += 1;
        throw new AxiosError('socket hang up', 'ECONNRESET', config);
      };

      await expect(api.placeStopOrder(stopOrder)).rejects.toBeInstanceOf(AmbiguousOrderError);
      expect(attempts, 'the venue may have acted, so the order may not be sent again').toBe(1);
    });
  });
});
