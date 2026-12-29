import {startFillPoll, type FillListener, type FillPoll, type FillSource} from './startFillPoll.js';

/** One poll per account, shared by every broker watching it: the history endpoint allows one request a minute. */
const polls = new Map<string, FillPoll>();

/**
 * Starts polling an account's fills, or joins the poll already running for it, and returns the call
 * that leaves it; the last to leave stops it.
 *
 * A new order's fill is found by its id, which is above every one seen. A resting order, a stop say, can
 * fill long after newer orders did, so the poll also follows what is working: an order that is no
 * longer open is looked up in its instrument's history, and reported if it filled.
 */
export async function watchTrading212Fills(
  key: string,
  source: FillSource,
  listener: FillListener
): Promise<() => void> {
  let poll = polls.get(key);
  if (!poll) {
    poll = startFillPoll(source);
    polls.set(key, poll);
    const started = poll;
    started.ready.catch(() => {
      if (polls.get(key) === started) {
        polls.delete(key);
      }
    });
  }
  const joined = poll;
  await joined.ready;
  joined.listeners.add(listener);
  return () => {
    joined.listeners.delete(listener);
    if (joined.listeners.size === 0 && polls.get(key) === joined) {
      polls.delete(key);
      joined.stop();
    }
  };
}
