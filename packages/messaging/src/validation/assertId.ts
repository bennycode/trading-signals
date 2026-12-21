/**
 * Parses a string as an integer ID and returns the numeric value.
 * Throws if the value is not a valid integer.
 */
export function assertId(value: string) {
  const text = value.trim();
  const id = Number(text);
  if (!/^\d+$/.test(text) || !Number.isSafeInteger(id) || id < 1) {
    throw new Error('Invalid ID');
  }
  return id;
}
