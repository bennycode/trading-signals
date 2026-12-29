import type {IbkrGatewayState} from './IbkrGatewayState.js';

export interface IbkrGatewayLauncherOptions {
  account: string;
  /** Account identity established during an earlier isolated login. */
  accountId?: string | undefined;
  gatewayUrl?: string | undefined;
  /** Reported as the launcher advances, so a caller can say "approve the push on your phone". */
  onStateChange?: ((state: IbkrGatewayState) => void) | undefined;
  /** Logs in through the login page's paper mode, which a paper username is refused without. */
  paper?: boolean | undefined;
  password: string;
  /** The second factor to pick when the account has several enrolled. */
  twoFactorMethod?: string | undefined;
}
