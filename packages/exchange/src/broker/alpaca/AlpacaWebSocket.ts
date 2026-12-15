import {ms} from 'ms';
import type {RetryConfig} from 'ts-retry-promise';
import {retry} from 'ts-retry-promise';
import {AlpacaStream, type AlpacaStreamCredentials} from './api/AlpacaStream.js';
import type {MinuteBarMessage, StreamMessage} from './api/schema/StreamSchema.js';

const hasErrorCode = (error: unknown): error is {code: string | number} => {
  return !!error && typeof error === 'object' && 'code' in error;
};

export interface AlpacaConnection {
  connectionId: string;
  stream: AlpacaStream;
}

type BarListener = (bar: MinuteBarMessage) => void;
type SharedConnection = AlpacaConnection & {barListeners: Map<string, Set<BarListener>>};

/**
 * Alpaca only allows 1 WebSocket connection per API key. This class manages
 * WebSocket connections as singletons to avoid the following error:
 * {"T":"error","code":406,"msg":"connection limit exceeded"}
 */
class AlpacaWebSocket {
  readonly #connections = new Map<string, SharedConnection>();
  readonly #credentialToConnectionId: Map<string, string> = new Map();

  /**
   * @see https://docs.alpaca.markets/docs/streaming-market-data#connection
   *
   * Retryable errors (transient):
   * - 406: connection limit exceeded (previous connection may time out)
   * - 407: slow client
   * - 500: internal error
   *
   * Non-retryable errors (permanent):
   * - 402: auth failed (invalid credentials)
   * - 404: auth timeout
   * - 405: symbol limit exceeded
   * - 409: insufficient subscription (plan upgrade required)
   */
  static readonly #NON_RETRYABLE_CODES = new Set([402, 404, 405, 409]);

  readonly #retryConfig: Partial<RetryConfig> = {
    delay: ms('30s'),
    retries: 'INFINITELY',
    retryIf: (error: unknown) => {
      console.error(`AlpacaWebSocket error: ${error}`);
      if (hasErrorCode(error) && AlpacaWebSocket.#NON_RETRYABLE_CODES.has(Number(error.code))) {
        return false;
      }
      return true;
    },
    timeout: 'INFINITELY',
  } as const;

  async #establishConnection(credentials: AlpacaStreamCredentials, source: string): Promise<AlpacaConnection> {
    // Check if we already have a connection for these credentials + source
    const singletonKey = `${credentials.apiKey}:${source}`;
    const existingConnectionId = this.#credentialToConnectionId.get(singletonKey);
    if (existingConnectionId) {
      const existing = this.#connections.get(existingConnectionId);
      if (existing) {
        return existing;
      }
    }

    const connectionId = crypto.randomUUID();

    return new Promise<AlpacaConnection>((resolve, reject) => {
      const stream = new AlpacaStream(credentials, source);

      stream.on('error', (error: unknown) => {
        console.error(`WebSocket streaming failed for ID "${connectionId}".`, error);
        reject(error);
      });

      stream.on('subscription', (message: unknown) => {
        console.log(`WebSocket streaming is subscribed with ID "${connectionId}":`, JSON.stringify(message));
      });

      stream.on('authenticated', () => {
        console.log(`WebSocket streaming is authenticated with ID "${connectionId}".`);
        const barListeners = new Map<string, Set<BarListener>>();
        const connection = {barListeners, connectionId, stream};
        this.#connections.set(connectionId, connection);
        this.#credentialToConnectionId.set(singletonKey, connectionId);

        stream.on('message', (message: StreamMessage) => {
          if (message.T === 'b') {
            for (const listener of barListeners.get(message.S) ?? []) {
              listener(message);
            }
          }
        });

        /**
         * Every close on this socket is currently a failure (transport drop).
         * In this case, we do a hard-exit so the orchestrator restarts the stream.
         */
        stream.once('close', () => {
          console.error(
            `Market-data WebSocket closed for "${connectionId}". Exiting so the orchestrator restarts the stream.`
          );
          process.exit(1);
        });

        resolve(connection);
      });
    });
  }

  async connect(credentials: AlpacaStreamCredentials, source: string): Promise<AlpacaConnection> {
    return retry(() => this.#establishConnection(credentials, source), this.#retryConfig);
  }

  /**
   * Bars from Alpaca come in minutes:
   * https://docs.alpaca.markets/docs/real-time-stock-pricing-data#minute-bars-bars
   */
  subscribeToBars(connectionId: string, symbol: string, cb: BarListener) {
    const connection = this.#connections.get(connectionId);
    if (!connection) {
      console.warn(`No connection found for "${connectionId}".`);
      return () => {};
    }

    // Accounts sharing a feed can watch the same instrument. Only the first and last change the upstream subscription.
    const {barListeners, stream} = connection;
    let listeners = barListeners.get(symbol);
    if (!listeners) {
      stream.subscribe('bars', [symbol]);
      listeners = new Set();
      barListeners.set(symbol, listeners);
    }
    listeners.add(cb);

    return () => {
      if (!listeners.has(cb)) {
        return;
      }
      if (listeners.size === 1) {
        stream.unsubscribe('bars', [symbol]);
        barListeners.delete(symbol);
      }
      listeners.delete(cb);
    };
  }
}

// Module-level singleton
export const alpacaWebSocket = new AlpacaWebSocket();
