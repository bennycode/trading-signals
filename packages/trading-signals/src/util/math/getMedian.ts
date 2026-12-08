/**
 * Sorts a copy of the series, so the input keeps the order its values were added in.
 */
export function getMedian(values: number[]) {
  const n = values.length;

  if (n === 0) {
    throw new Error('Cannot calculate median of empty array');
  }

  const sorted = [...values].sort((a, b) => a - b);

  // For even number of items, take the average of the two middle items
  if (n % 2 === 0) {
    return (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
  }

  // For odd number of items, return the middle item
  return sorted[Math.floor(n / 2)];
}
