/** A positional argument the command cannot run without, so its absence is a usage error. */
export function argument(args: readonly string[], index: number, what: string): string {
  const value = args[index];
  if (value === undefined) {
    throw new Error(`Missing ${what}. Run with --help to see the command's arguments.`);
  }
  return value;
}
