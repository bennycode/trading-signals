import {tmpdir} from 'node:os';
import path from 'node:path';
import {defineConfig} from 'vitest/config';

export default defineConfig({
  test: {
    env: {
      // Keeps test logs out of the `.database` folder of a bot that runs from this checkout.
      TYPEDTRADER_DB_DIRECTORY: path.join(tmpdir(), 'typedtrader-tests'),
    },
  },
});
