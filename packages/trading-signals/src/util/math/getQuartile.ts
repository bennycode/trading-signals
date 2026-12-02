import {getMedian} from './getMedian.js';

export function getQuartile(values: number[], q: 0.25 | 0.5 | 0.75) {
  const sorted = [...values].sort((a, b) => a - b);
  const n = sorted.length;

  // A single observation is its own minimum, median and maximum, so every quartile collapses onto it.
  if (n === 1) {
    return sorted[0];
  }

  const medianIndex = Math.floor(n / 2);

  if (q === 0.25) {
    return getMedian(sorted.slice(0, medianIndex));
  } else if (q === 0.75) {
    if (n % 2 === 0) {
      // Even number of items: the upper half is the last n/2 items
      return getMedian(sorted.slice(medianIndex));
    }
    // Odd number of items: the upper half excludes the median
    return getMedian(sorted.slice(medianIndex + 1));
  }
  return getMedian(sorted);
}
