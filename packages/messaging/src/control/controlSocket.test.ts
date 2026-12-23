import {existsSync, mkdtempSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {once} from 'node:events';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {describe, expect, it, onTestFinished} from 'vitest';
import {listenForControl, sendControlAction} from './controlSocket.js';

async function setup(run: (json: unknown) => Promise<unknown>) {
  const directory = mkdtempSync(path.join(tmpdir(), 'control-'));
  const socketPath = path.join(directory, 'bot.sock');
  writeFileSync(socketPath, 'left behind by a bot that was killed');
  const server = listenForControl(run, socketPath);
  onTestFinished(() => {
    server.close();
    rmSync(directory, {recursive: true});
  });
  await once(server, 'listening');
  return {server, socketPath};
}

describe('control socket', {concurrent: false}, () => {
  it('runs the action it was sent and answers with the result', async () => {
    const {socketPath} = await setup(async json => ({got: json}));

    expect(await sendControlAction('{"action":"quote"}', socketPath)).toEqual({got: {action: 'quote'}});
  });

  it('passes on why an action failed, and keeps listening', async () => {
    const {socketPath} = await setup(async () => {
      throw new Error('no such account');
    });

    await expect(sendControlAction('{}', socketPath)).rejects.toThrow('no such account');
    await expect(sendControlAction('not json', socketPath)).rejects.toThrow('JSON');
  });

  it('can only be opened by the user running the bot', async () => {
    const mask = process.umask();
    const {socketPath} = await setup(async () => null);

    expect((statSync(socketPath).mode & 0o777).toString(8)).toBe('600');
    expect(process.umask(), 'files written later keep their usual permissions').toBe(mask);
  });

  it('is gone once the bot stops', async () => {
    const {server, socketPath} = await setup(async () => null);
    server.close();
    await once(server, 'close');

    expect(existsSync(socketPath)).toBe(false);
    await expect(sendControlAction('{}', socketPath)).rejects.toThrow('ENOENT');
  });
});
