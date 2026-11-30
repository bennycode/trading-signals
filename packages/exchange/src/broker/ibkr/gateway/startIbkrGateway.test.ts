import {mkdir, mkdtemp, readFile, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {describe, expect, it} from 'vitest';
import {IbkrAPI} from '../api/IbkrAPI.js';
import {GATEWAY_DIR, GATEWAY_URL, ensureGateway} from './startIbkrGateway.js';

describe('GATEWAY_URL', () => {
  it('is the address IbkrAPI talks to by default', () => {
    expect(
      GATEWAY_URL,
      'a launcher on a different port than the broker default makes every example override it to work at all'
    ).toBe(IbkrAPI.URL_GATEWAY);
  });

  it('is not the port macOS gives to AirPlay Receiver', () => {
    expect(new URL(GATEWAY_URL).port, 'a gateway on 5000 loses the bind on any Mac with AirPlay on').not.toBe('5000');
  });
});

describe('ensureGateway', () => {
  /** A gateway that is already unpacked, so nothing is downloaded. */
  async function unpackedGateway(listenPort: string): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'ibkr-gateway-'));
    await mkdir(join(dir, 'bin'), {recursive: true});
    await mkdir(join(dir, 'root'), {recursive: true});
    await writeFile(join(dir, 'bin', 'run.sh'), '');
    await writeFile(
      join(dir, 'root', 'conf.yaml'),
      `ip2loc: US\nproxyRemoteSsl: true\n    listenPort: ${listenPort}\n`
    );
    return dir;
  }

  it('points IBKR’s shipped conf.yaml at the port the client talks to', async () => {
    const dir = await unpackedGateway('5000');

    await ensureGateway(dir);

    expect(
      await readFile(join(dir, 'root', 'conf.yaml'), 'utf8'),
      'the distribution ships 5000, which nothing here connects to'
    ).toContain(`listenPort: ${new URL(GATEWAY_URL).port}`);
  });

  it('leaves a conf.yaml that is already on the right port alone', async () => {
    const port = new URL(GATEWAY_URL).port;
    const dir = await unpackedGateway(port);

    await ensureGateway(dir);

    expect(await readFile(join(dir, 'root', 'conf.yaml'), 'utf8')).toContain(`listenPort: ${port}`);
  });

  it('refuses a conf.yaml with no port to set, rather than starting a gateway nothing can reach', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ibkr-gateway-'));
    await mkdir(join(dir, 'bin'), {recursive: true});
    await mkdir(join(dir, 'root'), {recursive: true});
    await writeFile(join(dir, 'bin', 'run.sh'), '');
    await writeFile(join(dir, 'root', 'conf.yaml'), 'ip2loc: US\n');

    await expect(ensureGateway(dir)).rejects.toThrow('listenPort');
  });
});

describe('GATEWAY_DIR', () => {
  it('is a usable path rather than a percent-encoded URL pathname', () => {
    expect(
      GATEWAY_DIR,
      'a file: URL pathname escapes spaces, so `existsSync` misses the gateway and re-downloads it every run'
    ).not.toContain('%');
  });

  it('is absolute, since the gateway is spawned with it as the working directory', () => {
    expect(GATEWAY_DIR.startsWith('/') || /^[A-Za-z]:/.test(GATEWAY_DIR)).toBe(true);
  });
});
