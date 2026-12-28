import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

describe('databaseDirectory', {concurrent: false}, () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each([undefined, ''])('defaults to .database when the variable is %j', async value => {
    vi.stubEnv('TYPEDTRADER_DB_DIRECTORY', value);
    const {databaseDirectory} = await import('./databaseDirectory.js');
    expect(databaseDirectory).toBe('.database');
  });

  it('uses the directory from the environment', async () => {
    vi.stubEnv('TYPEDTRADER_DB_DIRECTORY', '/data/bot');
    const {databaseDirectory} = await import('./databaseDirectory.js');
    expect(databaseDirectory).toBe('/data/bot');
  });
});
