import {describe, expect, it, vi} from 'vitest';
import {driveOnInterval} from './driveOnInterval.js';

describe('driveOnInterval', {concurrent: false}, () => {
  it('schedules no further tick once stopped during a tick', async () => {
    vi.useFakeTimers();
    try {
      const tick = Promise.withResolvers<void>();
      const onTrigger = vi.fn<(context: {now: () => number}) => Promise<void>>().mockReturnValueOnce(tick.promise);
      const stop = driveOnInterval({
        context: {now: Date.now},
        intervalMs: 60_000,
        onError: async () => {},
        onMessage: () => {},
        strategy: {onTrigger},
      });
      await vi.advanceTimersByTimeAsync(0);

      await stop();
      tick.resolve();
      await vi.advanceTimersByTimeAsync(10 * 60_000);

      expect(onTrigger, 'the tick under way when it stopped was its last').toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
