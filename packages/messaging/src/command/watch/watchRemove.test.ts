import {beforeEach, describe, expect, it, vi} from 'vitest';
import type {Watch, WatchAttributes} from '../../database/models/Watch.js';

const {mockWatchModel} = vi.hoisted(() => ({
  mockWatchModel: {
    destroy: vi.fn(),
    findByUserIdAndId: vi.fn<(userId: string, id: number) => WatchAttributes | undefined>(),
  },
}));

vi.mock(import('../../database/models/Watch.js'), () => ({
  Watch: mockWatchModel as unknown as typeof Watch,
}));

const {watchRemove} = await import('./watchRemove.js');

const watch: WatchAttributes = {
  accountId: 7,
  alertPrice: '110',
  baselinePrice: '100',
  createdAt: null,
  id: 5,
  intervalMs: 60_000,
  pair: 'BTC,USD',
  thresholdDirection: 'up',
  thresholdType: 'percent',
  thresholdValue: '10',
};

describe('watchRemove', {concurrent: false}, () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockWatchModel.findByUserIdAndId.mockReturnValue(watch);
  });

  it('does not remove a watch outside the user-scoped lookup', async () => {
    mockWatchModel.findByUserIdAndId.mockReturnValue(undefined);

    const result = await watchRemove('5', 'telegram:42');

    expect(result).toEqual({message: 'Watch with ID "5" not found'});
    expect(mockWatchModel.findByUserIdAndId).toHaveBeenCalledWith('telegram:42', 5);
    expect(mockWatchModel.destroy).not.toHaveBeenCalled();
  });

  it('preserves removal behavior for an owned watch', async () => {
    const result = await watchRemove('5', 'telegram:42');

    expect(result).toEqual({message: 'Watch "5" for BTC,USD removed successfully', watchId: 5});
    expect(mockWatchModel.destroy).toHaveBeenCalledWith(5);
  });
});
