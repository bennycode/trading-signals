import type {Page} from 'playwright';

/**
 * Selectors on the gateway's own login page, read off the served markup rather than guessed.
 *
 * They are IBKR's to change, and when they do this is where it breaks. The page is built from
 * `xyz*` class names: one form for the credentials and one per second-factor method, of which only
 * the matching one is shown.
 */
export const SELECTOR = {
  /** Shown only when the account has more than one second factor enrolled. */
  deviceChooser: 'select#xyz-field-multipleselect',
  /** The Live/Paper switch. Styled, so the input itself is never visible and its label takes the click. */
  paperSwitch: 'input#toggle1[name=paperSwitch]',
  paperSwitchLabel: 'label[for=toggle1]',
  password: '#xyz-field-password',
  /** IBKR's own "Didn't receive the notification?" link on the push-waiting page. */
  resendNotification: 'a.xyz-resendnotification',
  submit: 'button.xyz-button-login',
  username: '#xyz-field-username',
} as const;

/**
 * How long a push is left in front of the human before another is sent.
 *
 * IBKR expires an untapped push and then replaces the waiting page with a challenge-and-response
 * form, which has no field this automation can fill — so a login that was only ever waiting for a
 * tap ends as a form nobody is there to complete. Resending keeps a live push there instead.
 */
export const RESEND_INTERVAL_MS = 90_000;

/**
 * Flips the login page's Live/Paper switch to paper.
 *
 * Checked state is read first rather than clicked blindly, so the switch is left alone if IBKR
 * ever changes which mode the page opens in. The state is read back afterwards because the
 * alternative failure is silent: a switch that moved or stopped responding submits the paper
 * username against live, and IBKR only says so after the credentials have been sent.
 */
export async function selectPaperMode(page: Page): Promise<void> {
  const toggle = page.locator(SELECTOR.paperSwitch);

  if (!(await toggle.isChecked())) {
    await page.locator(SELECTOR.paperSwitchLabel).click();
  }

  if (!(await toggle.isChecked())) {
    throw new Error(
      'Could not switch the IBKR login page to paper trading mode. Its Live/Paper switch did not respond, and a paper username submitted in live mode is refused. The selectors are in `loginToIbkrGateway.ts`.'
    );
  }
}

/**
 * Asks IBKR for a fresh push, so an expired one does not leave the page on a form nobody will
 * fill.
 *
 * Absence is not an error: the link only exists while the push page is up, so it is gone once
 * IBKR has already fallen back, and a click that cannot land must not end a wait that the status
 * endpoint is still the authority on.
 */
export async function resendNotification(page: Page): Promise<void> {
  await page
    .locator(SELECTOR.resendNotification)
    .click({timeout: 2_000})
    .catch(() => undefined);
}

/**
 * Picks the second factor when the account has more than one enrolled.
 *
 * Absent for a single-factor account, so its absence is not an error. IBeam's own breakage here was
 * looking for a chooser by a stale id and timing out on a page that was waiting for a choice.
 */
export async function selectTwoFactorMethod(page: Page, method: string): Promise<void> {
  const chooser = page.locator(SELECTOR.deviceChooser);

  try {
    await chooser.waitFor({state: 'visible', timeout: 5_000});
  } catch {
    return;
  }

  const options = await chooser.locator('option').allTextContents();
  const match = options.find(option => option.toLowerCase().includes(method.toLowerCase()));

  if (!match) {
    throw new Error(`IBKR offers no second factor matching "${method}". Available: ${options.join(', ')}.`);
  }

  await chooser.selectOption({label: match});

  /*
   * Choosing an entry submits the chooser by itself and the page moves on, so a submit button is
   * usually gone by the time this runs. It is clicked only when one is actually there, and a
   * timeout here is not a failure: whether the login worked is decided by the status endpoint.
   */
  await page
    .locator('button[type=submit]:visible')
    .first()
    .click({timeout: 3_000})
    .catch(() => undefined);
}
