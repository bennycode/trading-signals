/** One polling loop per topic, each ended by {@link stop}. */
export class PollTimers {
  readonly #timers = new Map<string, NodeJS.Timeout>();

  /**
   * The first poll is scheduled rather than awaited, because a caller can only attach a listener
   * once it holds the topic id. Awaiting it here emitted the bars that had closed since
   * `openTimeInISO` into an empty emitter, losing them on every subscription.
   */
  start(topicId: string, poll: () => Promise<void>, intervalMs: number): void {
    this.#schedule(topicId, poll, intervalMs, 0);
  }

  /**
   * Chained rather than `setInterval`, so a tick never begins while the previous poll is still
   * awaiting `getHistory`. That call retries indefinitely by default, so with the gateway down
   * every overlapping tick would add another retry loop that `unwatchCandles` cannot reach, and
   * a transient error must not kill the timer or the feed stops silently.
   */
  #schedule(topicId: string, poll: () => Promise<void>, intervalMs: number, delayMs: number): void {
    const timer = setTimeout(async () => {
      await poll().catch(() => undefined);
      if (this.#timers.has(topicId)) {
        this.#schedule(topicId, poll, intervalMs, intervalMs);
      }
    }, delayMs);
    this.#timers.set(topicId, timer);
  }

  stop(topicId: string): void {
    clearTimeout(this.#timers.get(topicId));
    this.#timers.delete(topicId);
  }

  stopAll(): void {
    for (const topicId of this.#timers.keys()) {
      this.stop(topicId);
    }
  }
}
