/**
 * Sentinel string that reports can insert between sections to force the
 * messaging layer to deliver them as separate messages. Uses the ASCII form-feed
 * character (U+000C) because it never appears in natural report text.
 *
 * Messaging platforms that don't care about message boundaries can safely
 * treat it as a paragraph separator or strip it.
 */
export const MESSAGE_BREAK = '\f';

export abstract class Report<T extends Record<string, unknown> = Record<string, unknown>> {
  static NAME: string;

  readonly config: T;

  /**
   * When this report last ran, set by whatever schedules it before each run.
   *
   * A report whose content only changes on its own calendar — a monthly ranking read daily, say —
   * needs this to tell a first run of the period from a repeat, so the parts that should be
   * announced once are not announced on every run. Left unset for a one-off run, which is treated
   * as a first run.
   */
  previousRunAt?: number | undefined;

  constructor(config: T) {
    this.config = config;
  }

  /**
   * Execute the report and return a formatted string result
   * suitable for sending as a chat message.
   *
   * To deliver a report as multiple messages, separate sections with
   * {@link MESSAGE_BREAK}.
   */
  abstract run(): Promise<string>;
}
