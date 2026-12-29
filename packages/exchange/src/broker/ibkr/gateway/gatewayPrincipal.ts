import type {IbkrAPI} from '../api/IbkrAPI.js';
import type {IbkrGatewayLauncherOptions} from './IbkrGatewayLauncherOptions.js';

export function isSamePrincipal(owner: IbkrGatewayLauncherOptions, options: IbkrGatewayLauncherOptions): boolean {
  const sameLogin = owner.account === options.account && Boolean(owner.paper) === Boolean(options.paper);

  if (owner.accountId || options.accountId) {
    return Boolean(owner.accountId) && owner.accountId === options.accountId && sameLogin;
  }

  /*
   * Before enrollment has produced an account id, only the exact credential pair may share the
   * in-flight login. In particular, a guessed username must not bypass password verification.
   */
  return sameLogin && owner.password === options.password;
}

/** Reuses a session only when enrollment previously bound these credentials to its exact account. */
export async function assertAuthenticatedAccount(api: IbkrAPI, accountId: string | undefined): Promise<void> {
  if (!accountId) {
    throw new Error(
      'An authenticated IBKR gateway is already running, but these credentials have no verified IBKR account ID. Log that gateway out before adding or reconnecting the account so its credentials can be verified independently.'
    );
  }

  const accounts = await api.getAccounts();
  if (!accounts.accounts.includes(accountId)) {
    throw new Error(
      "The authenticated IBKR gateway does not serve the account previously verified for these credentials. Refusing to reuse another principal's session."
    );
  }
}

/** Whether something already answers on the port, so an existing gateway is not started twice. */
export async function isListening(api: IbkrAPI): Promise<boolean> {
  return api
    .getAuthStatus()
    .then(() => true)
    .catch(() => false);
}
