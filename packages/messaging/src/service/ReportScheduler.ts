import {AlpacaAPI} from '@typedtrader/exchange';
import {createReport, reportRequiresAccount} from 'trading-strategies';
import {Report, type ReportAttributes} from '../database/models/Report.js';
import {logger} from '../logger.js';
import {getAccountOrError} from '../validation/getAccountOrError.js';
import type {PlatformDispatcher} from './PlatformDispatcher.js';

interface ScheduledReport {
  reportId: number;
  timer: ReturnType<typeof setTimeout>;
}

export class ReportScheduler {
  readonly #dispatcher: PlatformDispatcher;
  readonly #scheduled: Map<number, ScheduledReport> = new Map();

  constructor(dispatcher: PlatformDispatcher) {
    this.#dispatcher = dispatcher;
  }

  async start(): Promise<void> {
    const rows = Report.findAllWithInterval();
    for (const row of rows) {
      try {
        this.scheduleReport(row);
      } catch (error) {
        logger.error({err: error, reportId: row.id, reportName: row.reportName}, 'Failed to schedule report');
      }
    }
  }

  stop(): void {
    for (const scheduled of this.#scheduled.values()) {
      clearTimeout(scheduled.timer);
    }
    this.#scheduled.clear();
  }

  scheduleReport(row: ReportAttributes, options: {runImmediately?: boolean} = {}): void {
    if (!row.intervalMs) {
      return;
    }

    if (this.#scheduled.has(row.id)) {
      return;
    }

    const intervalMs = row.intervalMs;
    const now = Date.now();
    const elapsed = row.lastRunAt ? now - row.lastRunAt : Infinity;
    const initialDelay = options.runImmediately || elapsed >= intervalMs ? 0 : intervalMs - elapsed;

    /*
     * Tracked here rather than read from `row`, which is captured once when the schedule is built:
     * `updateLastRunAt` writes to the database, so the captured row would report the same stale
     * value on every tick and a report that announces something once per period would announce it
     * on every run.
     */
    let previousRunAt = row.lastRunAt ?? undefined;

    const tick = async (): Promise<void> => {
      const startedAt = Date.now();
      Report.updateLastRunAt(row.id, startedAt);
      try {
        await this.#runAndNotify(row, previousRunAt);
      } catch (error) {
        logger.error({err: error, reportId: row.id, reportName: row.reportName}, 'Scheduled report failed');
      }
      previousRunAt = startedAt;
      const current = this.#scheduled.get(row.id);
      if (current) {
        current.timer = setTimeout(tick, intervalMs);
      }
    };

    this.#scheduled.set(row.id, {reportId: row.id, timer: setTimeout(tick, initialDelay)});
    logger.info(
      {initialDelay, intervalMs, lastRunAt: row.lastRunAt, reportId: row.id, reportName: row.reportName},
      'Scheduled report'
    );
  }

  unscheduleReport(reportId: number): void {
    const scheduled = this.#scheduled.get(reportId);
    if (scheduled) {
      clearTimeout(scheduled.timer);
      this.#scheduled.delete(reportId);
      logger.info({reportId}, 'Unscheduled report');
    }
  }

  async #runAndNotify(row: ReportAttributes, previousRunAt: number | undefined): Promise<void> {
    const config: unknown = JSON.parse(row.config);

    let api: AlpacaAPI | undefined;
    if (reportRequiresAccount(row.reportName)) {
      try {
        const account = getAccountOrError(row.userId, row.accountId);
        api = new AlpacaAPI({apiKey: account.apiKey, apiSecret: account.apiSecret, usePaperTrading: account.isPaper});
      } catch (error) {
        logger.warn(
          {accountId: row.accountId, err: error, reportId: row.id, userId: row.userId},
          'Account not available for report — skipping run'
        );
        return;
      }
    }

    const report = createReport(row.reportName, config, api);
    /*
     * Read before the row's own `lastRunAt` is advanced, so a report read more often than its
     * content changes can tell a first run of its period from a repeat and stay quiet on the repeats.
     */
    report.previousRunAt = previousRunAt;
    const result = await report.run();

    const sent = await this.#dispatcher.sendToUser(row.userId, result);
    if (sent) {
      logger.info({reportId: row.id, userId: row.userId}, 'Report result sent');
    }
  }
}
