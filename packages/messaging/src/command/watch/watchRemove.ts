import {Watch} from '../../database/models/Watch.js';
import {assertId} from '../../validation/assertId.js';

export interface WatchRemoveResult {
  message: string;
  watchId?: number;
}

// Request Example: "5"
export const watchRemove = async (request: string, userId: string): Promise<WatchRemoveResult> => {
  try {
    const watchId = assertId(request);
    const watch = Watch.findByUserIdAndId(userId, watchId);

    if (!watch) {
      return {message: `Watch with ID "${watchId}" not found`};
    }

    Watch.destroy(watchId);

    return {
      message: `Watch "${watchId}" for ${watch.pair} removed successfully`,
      watchId,
    };
  } catch (error) {
    if (error instanceof Error) {
      return {message: `Error removing watch: ${error.message}`};
    }
    return {message: 'Error removing watch'};
  }
};
