import axios, {AxiosError, AxiosHeaders} from 'axios';
import {describe, expect, it} from 'vitest';
import {simplifyError} from './simplifyError.js';
import {SimplifiedHttpError} from './SimplifiedHttpError.js';

function createClientThatFailsWith(error: AxiosError) {
  const client = axios.create();
  client.defaults.adapter = async () => {
    throw error;
  };
  simplifyError(client);
  return client;
}

function buildAxiosError(overrides: Partial<AxiosError>) {
  const error = new AxiosError('Request failed');
  error.isAxiosError = true;
  Object.assign(error, overrides);
  return error;
}

describe('simplifyError', () => {
  it('leaves the HTML page of a proxy out of the message, since users read it', () => {
    const data = '<html>\r\n<h1>401 Authorization Required</h1></html>';
    const error = new SimplifiedHttpError({data, status: 401, statusText: 'Unauthorized', url: 'https://a.test/clock'});

    expect(error.message).toBe('401 Unauthorized at https://a.test/clock');
    expect(error.data, 'code can still inspect it').toBe(data);
  });

  it('rejects the original error when it is not an AxiosError', async () => {
    const client = axios.create();
    const original = new Error('boom');
    client.defaults.adapter = async () => {
      throw original;
    };
    simplifyError(client);

    await expect(client.get('/whatever')).rejects.toBe(original);
  });

  it('exposes status, data and url on the rejected error so callers can introspect', async () => {
    const client = createClientThatFailsWith(
      buildAxiosError({
        config: {headers: new AxiosHeaders(), url: 'https://api.alpaca.markets/v2/orders/abc'},
        response: {
          config: {headers: new AxiosHeaders()},
          data: {code: 42210000, message: 'order is already in "filled" state'},
          headers: {},
          request: {res: {responseUrl: 'https://api.alpaca.markets/v2/orders/abc'}},
          status: 422,
          statusText: 'Unprocessable Entity',
        },
      })
    );

    await expect(client.get('/v2/orders/abc')).rejects.toMatchObject({
      data: {code: 42210000, message: 'order is already in "filled" state'},
      status: 422,
      url: 'https://api.alpaca.markets/v2/orders/abc',
    });
    await expect(client.get('/v2/orders/abc')).rejects.toBeInstanceOf(SimplifiedHttpError);
  });

  it('does not leak credential headers via the rejected error', async () => {
    const FAKE_KEY_ID = 'FAKE-KEY-ID';
    const FAKE_SECRET = 'FAKE-SECRET';
    const credentialHeaders = new AxiosHeaders({
      'APCA-API-KEY-ID': FAKE_KEY_ID,
      'APCA-API-SECRET-KEY': FAKE_SECRET,
    });
    const client = createClientThatFailsWith(
      buildAxiosError({
        config: {headers: credentialHeaders, url: 'https://api.alpaca.markets/v2/orders/abc'},
        response: {
          config: {headers: credentialHeaders},
          data: {message: 'forbidden'},
          headers: {},
          request: {res: {responseUrl: 'https://api.alpaca.markets/v2/orders/abc'}},
          status: 403,
          statusText: 'Forbidden',
        },
      })
    );

    try {
      await client.get('/v2/orders/abc');
      expect.fail('expected request to reject');
    } catch (caught) {
      const serialised = JSON.stringify(caught, Object.getOwnPropertyNames(caught));
      expect(serialised).not.toContain(FAKE_KEY_ID);
      expect(serialised).not.toContain(FAKE_SECRET);
    }
  });

  it('removes query credentials from the effective response URL', async () => {
    const FAKE_KEY = 'FAKE-ALPHA-VANTAGE-KEY';
    const client = createClientThatFailsWith(
      buildAxiosError({
        config: {headers: new AxiosHeaders(), url: '/query'},
        response: {
          config: {headers: new AxiosHeaders()},
          data: {message: 'forbidden'},
          headers: {},
          request: {
            res: {
              responseUrl: `https://www.alphavantage.co/query?function=TIME_SERIES_DAILY&apikey=${FAKE_KEY}`,
            },
          },
          status: 403,
          statusText: 'Forbidden',
        },
      })
    );

    try {
      await client.get('/query');
      expect.fail('expected request to reject');
    } catch (caught) {
      if (!(caught instanceof SimplifiedHttpError)) {
        throw caught;
      }
      expect(caught).toMatchObject({
        data: {message: 'forbidden'},
        status: 403,
        url: 'https://www.alphavantage.co/query',
      });
      expect(caught.message).toBe('403 Forbidden at https://www.alphavantage.co/query: {"message":"forbidden"}');
      expect(caught.message).not.toContain(FAKE_KEY);
    }
  });

  it('removes query credentials from the request URL fallback', async () => {
    const FAKE_KEY = 'FAKE-EODHD-KEY';
    const client = createClientThatFailsWith(
      buildAxiosError({
        config: {
          headers: new AxiosHeaders(),
          url: `/api/eod/AAPL.US?fmt=json&api_token=${FAKE_KEY}#response`,
        },
        response: {
          config: {headers: new AxiosHeaders()},
          data: {message: 'unauthorized'},
          headers: {},
          status: 401,
          statusText: 'Unauthorized',
        },
      })
    );

    try {
      await client.get('/api/eod/AAPL.US');
      expect.fail('expected request to reject');
    } catch (caught) {
      if (!(caught instanceof SimplifiedHttpError)) {
        throw caught;
      }
      expect(caught).toMatchObject({
        data: {message: 'unauthorized'},
        status: 401,
        url: '/api/eod/AAPL.US#response',
      });
      expect(caught.message).toBe('401 Unauthorized at /api/eod/AAPL.US#response: {"message":"unauthorized"}');
      expect(caught.message).not.toContain(FAKE_KEY);
    }
  });
});
