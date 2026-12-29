import {getAverage} from 'trading-signals';
import {DISTRIBUTION_MARGIN, UNREAD, measure, type Reading} from './checkReading.js';
import {type Bar, volumesByDirection} from './chartHealthWindow.js';

/**
 * Heavier trade on down bars than on up bars, by {@link DISTRIBUTION_MARGIN} rather than by any
 * margin at all. A rise in volume on its own says nothing about which side is in a hurry, which
 * is the whole point of separating the two. A window with no bars of one kind has nothing to
 * compare, which a relentless decline produces.
 */
export function readDistribution(window: readonly Bar[]): Reading {
  const {downVolumes, upVolumes} = volumesByDirection(window);

  return upVolumes.length === 0 || downVolumes.length === 0
    ? UNREAD
    : {
        fired: getAverage(downVolumes) > getAverage(upVolumes) * (1 + DISTRIBUTION_MARGIN),
        measures: [
          measure(
            'Volume',
            'down bars vs up bars',
            getAverage(downVolumes),
            getAverage(upVolumes) * (1 + DISTRIBUTION_MARGIN)
          ),
        ],
      };
}
