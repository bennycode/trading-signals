import {join} from 'node:path';
import {isAuthenticated, loginToIbkrGateway} from './loginToIbkrGateway.js';
import {GATEWAY_DIR, GATEWAY_URL, delay} from './startIbkrGateway.js';

/** Re-checked this often; a lapsed session is logged in again. */
const MAINTENANCE_INTERVAL_MS = 60_000;

/**
 * Logs in to the running gateway and keeps the session alive until interrupted.
 *
 * The session lapses roughly daily and IBKR then sends a fresh push, so this stays in the
 * foreground: it is a thing a human is expected to be near, not a daemon.
 */
export async function maintainGatewaySession(options: {
  account: string;
  certificateSpki: string;
  paper?: boolean | undefined;
  password: string;
  twoFactorMethod?: string | undefined;
}) {
  const logIn = async () => {
    /*
     * A paper login carries no second factor, so telling somebody to wait for a push would have
     * them watching a phone that never buzzes while the login has already finished.
     */
    console.info(
      options.paper
        ? 'No session, logging in.'
        : 'No session, logging in. Approve the push on your phone when it arrives.'
    );
    await loginToIbkrGateway({
      account: options.account,
      certificateSpki: options.certificateSpki,
      gatewayUrl: GATEWAY_URL,
      paper: options.paper,
      password: options.password,
      screenshotPath: join(GATEWAY_DIR, '..', '.gateway-outputs', `login-failed-${Date.now()}.png`),
      twoFactorMethod: options.twoFactorMethod,
    });
    console.info('Authenticated.');
  };

  /*
   * Only when there is no session. A gateway left running from earlier is often still logged in,
   * and logging in again would send a push for nothing.
   */
  if (await isAuthenticated(GATEWAY_URL)) {
    console.info('Already authenticated, keeping the existing session.');
  } else {
    await logIn();
  }

  // Nothing here is a retry loop against IBKR: a lapsed session is logged in again, a live one is left alone.
  for (;;) {
    await delay(MAINTENANCE_INTERVAL_MS);

    if (!(await isAuthenticated(GATEWAY_URL))) {
      await logIn().catch((error: unknown) => {
        console.error('Login failed, retrying at the next check:', error instanceof Error ? error.message : error);
      });
    }
  }
}
