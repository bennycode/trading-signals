import {IbkrBroker} from '@typedtrader/exchange';

const DEFAULT_CREDENTIAL_LABELS = {key: 'API key', secret: 'API secret'} as const;

/**
 * What the stored credential pair is called, for brokers where it is not an API key.
 *
 * IBKR issues none: the Client Portal Gateway holds a logged-in session and signs requests itself,
 * so the pair it needs is a username and password, and asking for an "API key" would be asking for
 * something that does not exist.
 *
 * Which username matters. IBKR gives the paper account its own, separate from the live one, and
 * the Web API has no switch between them — the credentials entered here are what decide the
 * environment, so the mode picked a moment ago has to be in the prompt or the wrong pair gets
 * typed in.
 */
export function credentialLabels(exchange: string, isPaper: boolean): {key: string; secret: string} {
  if (exchange !== IbkrBroker.NAME) {
    return DEFAULT_CREDENTIAL_LABELS;
  }

  return isPaper
    ? {key: 'IBKR paper trading username', secret: 'IBKR paper trading password'}
    : {key: 'IBKR Pro username', secret: 'IBKR Pro password'};
}
