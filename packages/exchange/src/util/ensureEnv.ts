/** Stops a script at startup, naming the missing variable, instead of failing later with a broker login error. */
export function ensureEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Environment variable "${name}" is missing or empty.`);
  }
  return value;
}
