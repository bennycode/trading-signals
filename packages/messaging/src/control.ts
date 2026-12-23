import {text} from 'node:stream/consumers';
import {sendControlAction} from './control/controlSocket.js';

/* Usage: npm run -s control -- '{"action":"strategy.list"}', or the same JSON on stdin. */
try {
  const result = await sendControlAction(process.argv[2] ?? (await text(process.stdin)));
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
