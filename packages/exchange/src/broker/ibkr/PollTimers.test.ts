import {afterEach, describe, expect, it, vi} from 'vitest';
import {PollTimers} from './PollTimers.js';

afterEach(() => {
  vi.useRealTimers();
});

// The tests share one fake clock.
describe('PollTimers', {concurrent: false}, () => {
  it('does not poll again when it was stopped during a poll', async () => {
    vi.useFakeTimers();
    const timers = new PollTimers();
    const request = Promise.withResolvers<void>();
    const poll = vi.fn(() => request.promise);

    timers.start('topic', poll, 1_000);
    await vi.advanceTimersByTimeAsync(0);
    timers.stop('topic');
    request.resolve();
    await vi.advanceTimersByTimeAsync(5_000);

    expect(poll).toHaveBeenCalledTimes(1);
  });

  it('keeps polling after a failed poll', async () => {
    vi.useFakeTimers();
    const timers = new PollTimers();
    const poll = vi.fn().mockRejectedValue(new Error('gateway down'));

    timers.start('topic', poll, 1_000);
    await vi.advanceTimersByTimeAsync(2_000);
    timers.stopAll();

    expect(poll).toHaveBeenCalledTimes(3);
  });
});
