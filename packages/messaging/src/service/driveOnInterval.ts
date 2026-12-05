/** What the clock needs of a strategy: a tick to run, and somewhere to say things. */
type Ticking<Context> = {
  onMessage?: ((text: string) => void) | undefined;
  onTrigger(context: Context): Promise<void>;
};

/**
 * Runs a strategy that decides on a clock rather than on one instrument's prices, and returns what
 * stops it. Ticks run one after another, never concurrently: a tick that overlapped the previous one
 * would read positions the previous one has already decided to change and place the same orders twice.
 *
 * Nothing is cancelled on the way out, because an interval strategy owns no pair whose book could be
 * cleared; what keeps it from repeating work across a restart is its own persisted state.
 */
export function driveOnInterval<Context>(options: {
  context: Context;
  intervalMs: number;
  /** Called when a tick fails; the clock stops then. */
  onError: (error: Error) => Promise<void>;
  onMessage: (text: string) => void;
  strategy: Ticking<Context>;
}): () => Promise<void> {
  const {context, intervalMs, onError, strategy} = options;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;

  strategy.onMessage = options.onMessage;

  const tick = async (): Promise<void> => {
    try {
      await strategy.onTrigger(context);
    } catch (error) {
      await onError(error instanceof Error ? error : new Error(String(error)));
      return;
    }
    if (!stopped) {
      timer = setTimeout(() => void tick(), intervalMs);
    }
  };

  /*
   * First tick right away, so a freshly added portfolio reports what it would do instead of leaving
   * the user to wait out an interval to find out. Repeating work is prevented by the strategy's own
   * state, not by the delay.
   */
  timer = setTimeout(() => void tick(), 0);

  return async () => {
    stopped = true;
    clearTimeout(timer);
    strategy.onMessage = undefined;
  };
}
