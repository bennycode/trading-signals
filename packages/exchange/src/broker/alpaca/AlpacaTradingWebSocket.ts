import {ms} from 'ms';
import {retry, type RetryConfig} from 'ts-retry-promise';
import {AlpacaTradingStream, type AlpacaTradingStreamCredentials} from './api/AlpacaTradingStream.js';
import {TradeUpdateMessageSchema, type TradeUpdateMessage} from './api/schema/TradingStreamSchema.js';

const hasErrorCode = (error: unknown): error is {code: string | number} => {
  return !!error && typeof error === 'object' && 'code' in error;
};

export interface AlpacaTradingConnection {
  connectionId: string;
  stream: AlpacaTradingStream;
}

/**
 * Manages the singleton WebSocket connection for Alpaca trading updates.
 * One connection per API key (account-wide, not per-symbol).
 *
 * @see https://docs.alpaca.markets/docs/websocket-streaming
 */
class AlpacaTradingWebSocket {
  readonly #connections: Map<string, AlpacaTradingConnection> = new Map();
  readonly #opening: Map<string, Promise<AlpacaTradingConnection>> = new Map();
  readonly #credentialToConnectionId: Map<string, string> = new Map();
  readonly #listeners: Map<string, Set<(message: TradeUpdateMessage) => void>> = new Map();

  static readonly #NON_RETRYABLE_CODES = new Set([402, 404, 405, 409]);

  readonly #retryConfig: Partial<RetryConfig> = {
    delay: ms('30s'),
    retries: 'INFINITELY',
    retryIf: (error: unknown) => {
      console.error(`AlpacaTradingWebSocket error: ${error}`);
      if (hasErrorCode(error) && AlpacaTradingWebSocket.#NON_RETRYABLE_CODES.has(Number(error.code))) {
        return false;
      }
      return true;
    },
    timeout: 'INFINITELY',
  } as const;

  async #establishConnection(
    credentials: AlpacaTradingStreamCredentials,
    reconnecting?: string
  ): Promise<AlpacaTradingConnection> {
    const singletonKey = credentials.apiKey;
    const existingConnectionId = reconnecting ?? this.#credentialToConnectionId.get(singletonKey);
    if (existingConnectionId && !reconnecting) {
      const existing = this.#connections.get(existingConnectionId);
      if (existing) {
        return existing;
      }
    }

    const connectionId = reconnecting ?? crypto.randomUUID();

    return new Promise<AlpacaTradingConnection>((resolve, reject) => {
      const stream = new AlpacaTradingStream(credentials);

      stream.on('error', (error: unknown) => {
        console.error(`Trading WebSocket failed for ID "${connectionId}".`, error);
        reject(error);
      });

      stream.on('listening', (message: unknown) => {
        console.log(`Trading WebSocket is listening with ID "${connectionId}":`, JSON.stringify(message));
      });

      stream.on('authenticated', () => {
        if (reconnecting && this.#credentialToConnectionId.get(singletonKey) !== connectionId) {
          // Disconnected while it was coming back, so nobody is listening any more.
          stream.close();
          reject(new Error(`Trading WebSocket "${connectionId}" was disconnected.`));
          return;
        }
        console.log(`Trading WebSocket is authenticated with ID "${connectionId}".`);
        const connection = {connectionId, stream};
        this.#connections.set(connectionId, connection);
        this.#credentialToConnectionId.set(singletonKey, connectionId);

        stream.listen(['trade_updates']);

        stream.on('trade_update', (data: unknown) => {
          const parsed = TradeUpdateMessageSchema.safeParse(data);
          if (parsed.success) {
            const listeners = this.#listeners.get(connectionId);
            if (listeners) {
              for (const cb of listeners) {
                cb(parsed.data);
              }
            }
          } else {
            console.warn(`Failed to parse trade update:`, parsed.error);
          }
        });

        /*
         * A socket drops on any network blip. Its listeners stay registered under the same ID, so
         * whoever watches fills keeps hearing them once it is back, without knowing it was gone.
         * Fills sent while it was down are not replayed.
         */
        stream.once('close', () => {
          if (this.#connections.get(connectionId)?.stream !== stream) {
            return;
          }
          this.#connections.delete(connectionId);
          console.error(`Trading WebSocket closed for ID "${connectionId}". Reconnecting.`);
          retry(() => this.#establishConnection(credentials, connectionId), this.#retryConfig).catch((error: unknown) =>
            console.error(`Trading WebSocket "${connectionId}" stays closed.`, error)
          );
        });

        resolve(connection);
      });
    });
  }

  /**
   * The key's connection, shared by everyone who asks, also while it is still being opened: Alpaca allows
   * one per key, so two opened at once would leave one of them retrying for nothing.
   */
  async connect(credentials: AlpacaTradingStreamCredentials): Promise<AlpacaTradingConnection> {
    const opening = this.#opening.get(credentials.apiKey);
    if (opening) {
      return opening;
    }
    const connecting = retry(() => this.#establishConnection(credentials), this.#retryConfig).finally(() =>
      this.#opening.delete(credentials.apiKey)
    );
    this.#opening.set(credentials.apiKey, connecting);
    return connecting;
  }

  onTradeUpdate(connectionId: string, cb: (message: TradeUpdateMessage) => void) {
    let listeners = this.#listeners.get(connectionId);
    if (!listeners) {
      listeners = new Set();
      this.#listeners.set(connectionId, listeners);
    }
    listeners.add(cb);
  }

  offTradeUpdate(connectionId: string, cb: (message: TradeUpdateMessage) => void) {
    const listeners = this.#listeners.get(connectionId);
    listeners?.delete(cb);
  }

  disconnect(connectionId: string) {
    const connection = this.#connections.get(connectionId);
    this.#connections.delete(connectionId);
    this.#listeners.delete(connectionId);
    for (const [key, id] of this.#credentialToConnectionId) {
      if (id === connectionId) {
        this.#credentialToConnectionId.delete(key);
      }
    }
    connection?.stream.close();
  }
}

export const alpacaTradingWebSocket = new AlpacaTradingWebSocket();
