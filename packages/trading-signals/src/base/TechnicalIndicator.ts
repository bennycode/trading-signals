import {NotEnoughDataError} from '../error/NotEnoughDataError.js';
import type {InputShapeOf} from './IndicatorInputShape.js';

type Nullable<Result> = Result | null;

interface Indicator<Result = number, Input = number> {
  isStable: boolean;
  add(input: Input): Nullable<Result>;
  getRequiredInputs(): number;
  getResult(): Nullable<Result>;
  getResultOrThrow(): Result;
  replace(input: Input): Nullable<Result>;
  update(input: Input, replace: boolean): Nullable<Result>;
  updates(input: Input[], replace: boolean): Nullable<Result>[];
}

/**
 * Implements common update behaviour among indicators.
 */
export abstract class TechnicalIndicator<
  Result,
  Input,
  State extends object = Record<string, never>,
> implements Indicator<Result, Input> {
  protected result: Result | undefined;
  protected state: State = {} as State;
  #previousState?: State;

  /**
   * The candle fields this indicator consumes, as a runtime value. The type ties the
   * declaration to the `Input` generic, so a mismatching shape fails to compile.
   */
  abstract readonly inputShape: InputShapeOf<Input>;

  abstract getRequiredInputs(): number;

  protected trackState(replace: boolean) {
    if (replace) {
      if (this.#previousState === undefined) {
        /*
         * A replacement before any input still needs a rollback baseline, so repeated
         * replacements of the first logical input remain replacements.
         */
        this.#previousState = structuredClone(this.state);
      } else {
        this.state = structuredClone(this.#previousState);
      }
    } else {
      this.#previousState = structuredClone(this.state);
    }
  }

  /**
   * Snapshot of the result and the mutable state, so two indicator instances fed the same
   * inputs can be compared.
   */
  getState() {
    return structuredClone({...this.state, result: this.result});
  }

  getResult() {
    try {
      return this.getResultOrThrow();
    } catch {
      return null;
    }
  }

  getResultOrThrow() {
    if (this.result === undefined) {
      throw new NotEnoughDataError(this.getRequiredInputs());
    }

    return this.result;
  }

  get isStable() {
    return this.result !== undefined;
  }

  add(input: Input) {
    return this.update(input, false);
  }

  replace(input: Input) {
    return this.update(input, true);
  }

  abstract update(input: Input, replace: boolean): Result | null;

  updates(inputs: readonly Input[], replace: boolean = false) {
    return inputs.map(input => this.update(input, replace));
  }
}

/**
 * Tracks results of an indicator over time.
 */
export abstract class IndicatorSeries<
  Input = number,
  State extends object = Record<string, never>,
> extends TechnicalIndicator<number, Input, State> {
  protected previousResult?: number;

  protected setResult(value: number, replace: boolean) {
    // When replacing the latest value, restore previous result first
    if (replace) {
      this.result = this.previousResult;
    }

    // Cache previous result
    this.previousResult = this.result;

    // Set new result
    return (this.result = value);
  }

  /**
   * Restores `result` to the previously committed state. Useful for sparse indicators
   * (e.g. swing-point or breakout detectors) whose `replace()` can invalidate a prior
   * emission without producing a new one — in that case the indicator must unwind its
   * last `setResult()` call rather than silently keep a stale value.
   */
  protected rollbackLastResult(): void {
    this.result = this.previousResult;
  }
}
