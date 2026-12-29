import type {CandleRun} from './CandleRun.js';

type Turns = {getStore(): CandleRun | undefined; run<R>(run: CandleRun, step: () => R): R};

let inTurnOf: Turns | undefined;

/**
 * The run whose turn the code is in, so a stop asked for from inside that turn does not wait on it.
 * Loaded on first use, not imported: the docs site bundles this package for the browser, which has no
 * `node:async_hooks`. Its backtests stop a run only from outside its turns, so there no turn needs to be
 * known.
 */
export function turns(): Turns {
  inTurnOf ??=
    typeof process === 'undefined'
      ? {getStore: () => undefined, run: (_run, step) => step()}
      : new (process.getBuiltinModule('node:async_hooks').AsyncLocalStorage)<CandleRun>();
  return inTurnOf;
}
