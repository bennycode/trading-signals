import type {Browser, Page} from 'playwright';
import {IbkrAPI} from '../api/IbkrAPI.js';
import {
  RESEND_INTERVAL_MS,
  SELECTOR,
  resendNotification,
  selectPaperMode,
  selectTwoFactorMethod,
} from './loginPrompts.js';

/**
 * Playwright, loaded only when a login actually happens.
 *
 * An optional peer dependency rather than a real one: it pulls a browser of its own, and someone
 * trading on Alpaca should not download Chromium to install this package. Imported dynamically so
 * its absence is a clear instruction at the point of use instead of a resolution failure at
 * import time.
 */
async function loadChromium() {
  try {
    return (await import('playwright')).chromium;
  } catch {
    throw new Error(
      'Logging into the IBKR gateway needs a browser, because its login form is built by client-side JavaScript and has no form to post to. Install the optional peer dependency with `npm i playwright`, or start and log into the gateway yourself and construct the client without `account`/`password`.'
    );
  }
}

export interface IbkrLoginOptions {
  account: string;
  /** SHA-256 SPKI for the private certificate generated for this managed gateway process. */
  certificateSpki: string;
  gatewayUrl: string;
  /**
   * Whether to log in in paper trading mode.
   *
   * The login page has a Live/Paper switch that defaults to live, and the two modes are not
   * interchangeable: a paper username submitted in live mode is refused with "You have selected
   * the Live Account Mode, but the specified user is a Paper Trading user", which costs the full
   * second-factor wait before anything says so.
   */
  paper?: boolean | undefined;
  /** Written here when the login fails, which is the only way to tell a prompt from a changed form. */
  screenshotPath?: string;
  /** How long to wait for the second factor, which needs a human to tap the push. */
  twoFactorTimeoutMs?: number;
  /** The entry to pick in the device chooser, matched case-insensitively. */
  twoFactorMethod?: string | undefined;
  password: string;
}

/** Whether the gateway reports a usable session, which is the only authority on whether we are in. */
export async function isAuthenticated(gatewayUrl: string): Promise<boolean> {
  // Through `IbkrAPI` so the gateway's self-signed certificate is handled exactly as it is at runtime.
  const status = await new IbkrAPI({gatewayUrl}).getAuthStatus().catch(() => undefined);
  return Boolean(status?.authenticated);
}

/**
 * Drives the gateway's login page to completion.
 *
 * Success is taken from the gateway's own status endpoint rather than from text on the page: the
 * wording is IBKR's to change, while `authenticated` is the thing that actually decides whether a
 * request will work. IB Key sends a push, so the wait after submitting is a wait for a human.
 */
export async function loginToIbkrGateway(options: IbkrLoginOptions): Promise<void> {
  const {account, certificateSpki, gatewayUrl, password, screenshotPath} = options;
  const twoFactorMethod = options.twoFactorMethod ?? 'IB Key';
  const twoFactorTimeoutMs = options.twoFactorTimeoutMs ?? 240_000;

  let browser: Browser | undefined;

  try {
    const chromium = await loadChromium();
    browser = await chromium.launch({args: [`--ignore-certificate-errors-spki-list=${certificateSpki}`]});
    /*
     * The gateway's certificate is self-signed, but Chromium only exempts the fresh SPKI generated
     * for the process we started. A different process on the same loopback origin therefore fails
     * TLS before it can present username or password fields.
     */
    const context = await browser.newContext();
    const page = await context.newPage();

    await page.goto(`${gatewayUrl}/sso/Login?forwardTo=22&RL=1&ip2loc=on`, {waitUntil: 'domcontentloaded'});

    if (options.paper) {
      await selectPaperMode(page);
    }

    assertGatewayOrigin(page, gatewayUrl);
    await page.locator(SELECTOR.username).fill(account);
    assertGatewayOrigin(page, gatewayUrl);
    await page.locator(SELECTOR.password).fill(password);
    await page.locator(SELECTOR.submit).click();

    await selectTwoFactorMethod(page, twoFactorMethod);

    const deadline = Date.now() + twoFactorTimeoutMs;
    let nextResendInMillis = Date.now() + RESEND_INTERVAL_MS;

    while (Date.now() < deadline) {
      if (await isAuthenticated(gatewayUrl)) {
        return;
      }

      if (Date.now() >= nextResendInMillis) {
        await resendNotification(page);
        nextResendInMillis = Date.now() + RESEND_INTERVAL_MS;
      }

      await page.waitForTimeout(2_000);
    }

    if (screenshotPath) {
      await page.screenshot({path: screenshotPath});
    }

    throw new Error(
      `IBKR did not confirm the session within ${Math.round(twoFactorTimeoutMs / 1_000)}s. It pushed a notification to the phone enrolled for this account, which has to be tapped.${screenshotPath ? ` The page it gave up on is at ${screenshotPath}.` : ''}`
    );
  } finally {
    await browser?.close();
  }
}

/** Refuses redirects before either half of the credential pair is written into the page. */
function assertGatewayOrigin(page: Page, gatewayUrl: string): void {
  const expectedOrigin = new URL(gatewayUrl).origin;
  const currentUrl = page.url();

  if (new URL(currentUrl).origin !== expectedOrigin) {
    throw new Error(
      `Refusing to send IBKR credentials because the gateway login left "${expectedOrigin}" for "${currentUrl}".`
    );
  }
}
