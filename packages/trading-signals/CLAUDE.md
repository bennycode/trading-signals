# Adding a New Indicator

Reference implementation: [PR #1214 (MFI)](https://github.com/bennycode/trading-signals/pull/1214) shows all steps end to end, including the signal conventions.

1. **Pick the category folder** — `src/momentum/`, `src/trend/`, `src/volatility/` or `src/volume/`. Create a directory named after the indicator code in uppercase, with the class file named after the exported class: `src/trend/AROON/Aroon.ts`.
2. **Extend the right base class** (`src/base/Indicator.ts`):
   - Single-number result → `IndicatorSeries` (or `TrendIndicatorSeries` for signal tracking). Use `setResult()`.
   - Zero-line oscillator (above zero = bullish pressure, below = bearish) → `ZeroCrossSeries`. It implements `calculateSignalState` once for the whole family — the subclass writes no signal code (see AO, MOM, PPO, TRIX, ADOSC, CMF, EMV, VROC).
   - Overbought/oversold oscillator (overbought = bullish pressure, oversold = bearish) → `ThresholdCrossSeries`. Like `ZeroCrossSeries` it implements `calculateSignalState` once — the subclass passes its literature defaults via `super({overbought, oversold})` and writes no signal code (see RSI, MFI, CMO, WILLR).
   - Multi-value result (e.g. `{aroonUp, aroonDown}`) → `TechnicalIndicator<Result, Input>`, or `TrendIndicator<Result, Input>` when the indicator emits a signal — it provides `setResult()` with previous-result caching and signal-change tracking. Export the result type. On a plain `TechnicalIndicator`, `this.result` is assigned directly.
3. **Use shared building blocks** — input types from `src/base/Candle.type.ts` (`HighLow`, `HighLowClose`, …), `pushUpdate()` from `src/util/` for the sliding candle window, and existing indicators (SMA, EMA, ATR, …) as internal components instead of reimplementing them.
4. **Implement the contract** — declare `inputShape` (the compiler derives it from the `Input` generic, so a mismatch fails to compile, except between `PRICE` and `VOLUME`, which are both numbers: name that parameter `volume` when it is one, which a test checks; `MovingAverage` subclasses inherit the declaration). Nothing checks the shape at runtime: the `Input` generic already refuses a wrong input at the call site, and `inputShape` exists for consumers that receive candles as data, where that type is gone. `getRequiredInputs()` returns the warm-up count; `update(input, replace)` returns the result or `null` during warm-up. `replace()` must be correct: if the result is a pure function of the candle window, `pushUpdate()` handles it; if the indicator carries smoothing state, restore the previous state on replace.
5. **No constructor parameter properties** — the codebase compiles with `erasableSyntaxOnly`, so declare fields explicitly and assign them in the constructor.
6. **Write the class JSDoc with intent** — indicator name and code, type (Trend/Momentum/…), what it tells a trader, and `@see` links to sources (e.g. Investopedia, Tulip Indicators). When the indicator has an established interpretation (e.g. overbought/oversold thresholds), state it in an "Interpretation:" paragraph.
7. **Encode the interpretation as a signal** — if the JSDoc claims an interpretation, implement it in `calculateSignalState` (via `TrendIndicatorSeries`, or `TrendIndicator` for multi-value results like `StochasticOscillator`) so the claim is executable, not decorative. Zero-line oscillators get this for free by extending `ZeroCrossSeries` (step 2) — only implement `calculateSignalState` when the indicator reads the zero line differently. Convention: `TradingSignal` reports the direction of current pressure, not trade advice — overbought → `BULLISH`, oversold → `BEARISH` (see RSI, MFI, STOCH). Neutral or warm-up states must map to `SIDEWAYS` / `UNKNOWN` so a dead market never fabricates a directional signal.
8. **Export it** — add the class to the category `index.ts` (alphabetical order) and add the indicator to the "Supported Technical Indicators" list in `README.md` (alphabetical order). Describe the constructor in `src/indicatorParameters.ts` so CLI validation and the generated examples recognize it.
9. **Write co-located tests** (`<Name>.test.ts`, 100% coverage is enforced):
   - Register the shared contract fixture (`src/fixtures/testIndicatorContract.ts`) once per indicator, at top level outside the `describe` block. It covers the warm-up contract (unstable, `getResult()` null, `getResultOrThrow()` throws `NotEnoughDataError`) and `replace()` state consistency, so no hand-written tests for those:
     ```ts
     testIndicatorContract({
       create: () => new MOM(5),
       divergentInput: 1_000,
       inputs: [81.59, 81.06, 82.87, 83.0, 83.61, 83.15, 82.84],
     });
     ```
   - Verify results against external reference data. Prefer [Tulip Indicators test data](https://github.com/TulipCharts/tulipindicators/blob/v0.9.1/tests/untest.txt), link the exact lines in a comment, and tag the test with `{tags: ['tulipindicators']}`.
   - Add a single-instance bidirectional `replace()` test asserting exact values for the original, replaced and restored results — the contract fixture only checks state equality, not the concrete numbers.
   - Cover every signal state the indicator can emit (`UNKNOWN`, `BULLISH`, `BEARISH`, `SIDEWAYS`) with its own test.
   - Cover behavioral edge cases so a mutated comparison operator fails the suite (e.g. tie-breaking of equal extremes in Aroon, zero total money flow in MFI).
10. **Add a docs demo** — create `packages/trading-signals-docs/src/indicator-demos/<category>/<Class>.demo.tsx` exporting an `IndicatorConfig` and register it in that folder's `index.tsx`. The config's `id` becomes the page URL, e.g. `/indicators/momentum/mom`. Run `npm run generate` in `packages/trading-signals-docs` to create the page and sidebar entry (the build also does this). The docs site consumes the built library, so preview with `npm run start:docs` from the repo root — it rebuilds the package first.

# Coding Conventions

Comments explain domain intent in plain language and must not reference concrete code constructs — method names, field names, or types rot the moment the code changes.

```ts
// ❌ Bad: names `this.result` and `setResult()`, which ties the comment to the implementation
// PVT accumulates onto the running total. `this.result` still carries that candle's
// contribution until `setResult()` unwinds it, which would count the bar twice.

// ✅ Good: states the domain rule only
// PVT accumulates onto the running total, so a replacement has to build on the total
// from before the replaced candle.
```

Wrap variables in quotes for log clarity.

```ts
// ❌ Bad: Interpolated values blend into the message
console.log(`Account with ID ${accountId} not found`);

// ✅ Good: Quotes make variable values stand out
console.log(`Account with ID "${accountId}" not found`);
```

Avoid using "should" in test descriptions, as its constant repetition makes them tedious to read. Instead, write the description as a clear statement of what the code does.

```ts
// ❌ Bad: Describes what the code "should" do
it('should return 1 for a bullish setup', () => {});

// ✅ Good: Describes what the code "does"
it('returns 1 for a bullish setup', () => {});
```

Add blank lines before and after control statements to improve readability.

```ts
// ❌ Bad: For-statement is tied to variable declaration
const td = new TDS();
for (let i = 0; i < 5; i++) {
  td.add(i);
}

// ✅ Good: Visual space between variable declaration and for-statement
const td = new TDS();

for (let i = 0; i < 5; i++) {
  td.add(i);
}
```

Verify the exact expected value and keep tests as clear and readable as possible.

```ts
// ❌ Bad: The test slices the input array and uses a boolean condition to assert the result,
// which makes the intent less clear and harder to debug.
it('correctly calculates the IQR', () => {
  const prices = [7, 7, 31, 31, 47, 75, 87, 115, 116, 119, 119, 155, 177];
  const iqr = new IQR(13);

  for (const v of values.slice(0, -1)) {
    iqr.update(v, false);
  }

  const result = iqr.update(values.at(-1)!, false);
  expect(result).toBe(88);
});

// ✅ Good: All values are passed in clearly, and the expected IQR value is asserted directly,
// making the test easier to understand and maintain.
it('correctly calculates the IQR', () => {
  const prices = [7, 7, 31, 31, 47, 75, 87, 115, 116, 119, 119, 155, 177];
  const iqr = new IQR(13);

  for (const value of values) {
    iqr.add(value);
  }

  expect(iqr.getResultOrThrow()).toBe(88);
});
```

In test cases, prefer using the convenience methods `add(i)` instead of `update(i, false)` and `replace(i)` instead of `update(i, true)`:

```ts
// ❌ Bad: Using `update` directly
it('returns null until enough values are provided', () => {
  const iqr = new IQR(5);

  for (let i = 0; i < 4; i++) {
    const result = iqr.update(i, false);
    expect(result).toBeNull();
  }
});

// ✅ Good: Using `add` for clarity and intent
it('returns null until enough values are provided', () => {
  const iqr = new IQR(5);

  for (let i = 0; i < 4; i++) {
    const result = iqr.add(i);
    expect(result).toBeNull();
  }
});
```

The same applies in plural: feed a test series through an `add()` loop instead of `updates(inputs, false)` — the boolean is the same noise, and the lone `replace()` under test stands out.

```ts
// ❌ Bad: `updates` drags the replace flag along
ema.updates(prices, false);

// ✅ Good: A plain loop states the intent without the flag
for (const price of prices) {
  ema.add(price);
}
```

Avoid explicitly specifying generic type parameters when a default is already provided:

```ts
// ❌ Bad: Redundant generic type argument
export class IQR extends IndicatorSeries<number> {}

// ✅ Good: Rely on the default generic
export class IQR extends IndicatorSeries {}
```

Prefer inferred return types over explicit return types to keep code cleaner and reduce duplication:

```ts
// ❌ Bad: Explicit return type
override update(data: HighLowCloseVolume, replace: boolean) { }

// ✅ Good: Let TypeScript infer the return type
override update(data: HighLowCloseVolume, replace: boolean) { }
```

Use `as const` for both test inputs and expected outputs. When looping, prefer `forEach` instead of manual index-based `for` loops:

```ts
// ❌ Bad: Missing const assertions, so "expectations" can be mutated (values shifted)
it('calculates the moving average based on the last 5 prices', () => {
  const prices = [91, 90, 89, 88, 90];
  const expectations = ['89.33'];
  const wma = new WMA(5);

  for (const price of prices) {
    const result = wma.add(price);

    if (result) {
      const expected = expectations.shift();
      expect(result.toFixed(2)).toBe(expected);
    }
  }

  expect(wma.isStable).toBe(true);
});

// ✅ Good: Use readonly arrays and match results using an "offset"
it('calculates the moving average based on the last 5 prices', () => {
  const prices = [91, 90, 89, 88, 90] as const;
  const expectations = ['89.33'] as const;
  const wma = new WMA(5);
  const offset = wma.getRequiredInputs() - 1;

  prices.forEach((price, i) => {
    const result = wma.add(price);

    if (result) {
      const expected = expectations[i - offset];
      expect(result.toFixed(2)).toBe(expected);
    }
  });

  expect(wma.isStable).toBe(true);
});
```

When testing the `replace()` method, verify bidirectional replacement by testing original vs replaced values and then restoring back to the original:

```ts
// ❌ Bad: Only tests that replace changes the value
it('can replace recently added values', () => {
  const stoch = new StochasticOscillator({dPeriod: 3, kPeriod: 5, kSlowingPeriod: 3});

  for (let i = 0; i < 9; i++) {
    stoch.add({close: 50 + i, high: 100, low: 10});
  }

  const resultBefore = stoch.getResultOrThrow();

  stoch.add({close: 80, high: 100, low: 10});
  stoch.replace({close: 30, high: 100, low: 10});

  const resultAfter = stoch.getResultOrThrow();

  expect(resultAfter.stochK).not.toBe(resultBefore.stochK);
});

// ✅ Good: Tests replacement and restoration to verify replace functionality
it('replaces the most recently added value', () => {
  const stoch = new StochasticOscillator({dPeriod: 3, kPeriod: 5, kSlowingPeriod: 3});

  for (let i = 0; i < 9; i++) {
    stoch.add({close: 50 + i, high: 100, low: 10});
  }

  const originalValue = {close: 80, high: 100, low: 10} as const;
  const replacedValue = {close: 30, high: 100, low: 10} as const;

  const originalResult = stoch.add(originalValue);
  const replacedResult = stoch.replace(replacedValue);

  expect(replacedResult?.stochK).not.toBe(originalResult?.stochK);

  const restoredResult = stoch.replace(originalValue);

  expect(restoredResult?.stochK).toBe(originalResult?.stochK);
});
```

Always use `setResult()` to update indicator results in inherited classes. Never assign directly to `this.result`:

```ts
// ❌ Bad: Direct assignment breaks signal tracking
override update(candle: HighLowClose<number>, replace: boolean) {
  // ... calculation logic ...
  return (this.result = calculatedValue);
}

// ✅ Good: Using setResult() properly maintains previousResult for signal tracking
override update(candle: HighLowClose<number>, replace: boolean) {
  // ... calculation logic ...
  return this.setResult(calculatedValue, replace);
}
```

Use a closed `type` alias for data shapes (indicator results, candle types). Reserve `interface` for contracts that classes `implement`. Standalone files holding only type definitions carry the `.type.ts` suffix (singular, like `.test.ts`), e.g. `src/base/Candle.type.ts`.

```ts
// ❌ Bad: a result shape is a fixed data contract, not an extension point
export interface AroonResult {
  aroonDown: number;
  aroonUp: number;
}

// ✅ Good: closed type alias
export type AroonResult = {
  aroonDown: number;
  aroonUp: number;
};

// ✅ Good: interface for a contract that classes implement
interface Indicator<Result, Input> {
  isStable: boolean;
  add(input: Input): Result | null;
}
```
