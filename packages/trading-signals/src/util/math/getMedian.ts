export function getMedian(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const n = sorted.length;

  if (n === 0) {
    throw new Error('Cannot calculate median of empty array');
  }

  // For even number of items, take the average of the two middle items
  if (n % 2 === 0) {
    return (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
  }

  // For odd number of items, return the middle item
  return sorted[Math.floor(n / 2)];
}
