/** The live demo and its generated TypeScript example use the very same constructor and arguments. */
export interface IndicatorExample<T> {
  (): T;
  readonly ctor: {readonly prototype: T};
  readonly args: readonly unknown[];
}

export function isIndicatorExample(value: unknown): value is IndicatorExample<unknown> {
  return typeof value === 'function' && 'ctor' in value && 'args' in value;
}

type ExampleArguments<Args extends unknown[]> = {
  [K in keyof Args]: Args[K] extends {add(input: never): unknown} ? IndicatorExample<Args[K]> : Args[K];
};

/** Nested examples build fresh indicator instances on every call, including each of MACD's averages. */
export function indicatorExample<Args extends unknown[], T>(
  ctor: new (...args: Args) => T,
  ...args: ExampleArguments<NoInfer<Args>>
): IndicatorExample<T> {
  const create = () => {
    const values = args.map(arg => (isIndicatorExample(arg) ? arg() : arg));
    return new ctor(...(values as Args));
  };
  return Object.assign(create, {args, ctor});
}
