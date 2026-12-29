import {getAvailableReportNames} from 'trading-strategies';
import {Account} from '../database/models/Account.js';
import {inlineKeyboard} from './wizards/shared.js';
import {INTERVAL_CALLBACK_PREFIX, MODE_CALLBACK_PREFIX} from './reportCallbackPrefixes.js';

type ReportInputValidation = {ok: true; reportName: string} | {ok: false; message: string};

export function isKnownReport(reportName: string) {
  return getAvailableReportNames().includes(reportName);
}

/**
 * Parses a `reportInput` string (`"<reportName>"` or `"<reportName> <accountId>"`)
 * extracted from a callback payload and verifies both the report name and, if
 * present, that the account belongs to the sender. Defense-in-depth against a
 * tampered callback_data that tries to run a report against someone else's
 * account or a report the bot does not expose.
 */
export function validateReportInput(userId: string, reportInput: string): ReportInputValidation {
  const [reportName = '', accountIdStr] = reportInput.split(/\s+/);

  if (!isKnownReport(reportName)) {
    return {message: `Unknown report "${reportName}".`, ok: false};
  }

  if (accountIdStr !== undefined) {
    const accountId = Number.parseInt(accountIdStr, 10);
    if (!Number.isFinite(accountId) || !Account.findByUserIdAndId(userId, accountId)) {
      return {message: 'Account not found.', ok: false};
    }
  }

  return {ok: true, reportName};
}

export function runModeKeyboard(reportInput: string) {
  return inlineKeyboard([
    [{callback_data: `${MODE_CALLBACK_PREFIX}once:${reportInput}`, text: 'Run once'}],
    [{callback_data: `${MODE_CALLBACK_PREFIX}schedule:${reportInput}`, text: 'Schedule recurring'}],
  ]);
}

export function intervalKeyboard(reportInput: string) {
  const button = (interval: string) => ({
    callback_data: `${INTERVAL_CALLBACK_PREFIX}${interval}:${reportInput}`,
    text: interval,
  });
  return inlineKeyboard([['1m', '1h', '6h'].map(button), ['12h', '1d', '1w'].map(button)]);
}
