import {spawn, type ChildProcess} from 'node:child_process';
import {existsSync} from 'node:fs';
import {mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {Readable} from 'node:stream';
import {IbkrAPI} from '../api/IbkrAPI.js';
import {SimplifiedHttpError} from '../../../util/SimplifiedHttpError.js';
import {configureManagedCertificate} from './gatewayCertificate.js';
import {run} from './runCommand.js';

/**
 * Runs IBKR's Client Portal Gateway and keeps a session on it.
 *
 * The gateway is IBKR's own Java program: it holds the logged-in session and signs every request,
 * which is why {@link IbkrBroker} carries no credentials. What it does not do is log itself in —
 * that is a web form, so a browser drives it here.
 *
 * Replaces IBeam, which did the same job in a prebuilt image. The credentials are typed into a
 * login form either way, so whatever performs that step reads them in the clear; doing it here
 * keeps that to this file and Playwright rather than a third-party image.
 */
export const GATEWAY_DOWNLOAD_URL = 'https://download2.interactivebrokers.com/portal/clientportal.gw.zip';

/**
 * Where the unpacked gateway lives, gitignored because it is a vendor binary.
 *
 * Built from `import.meta.dirname` rather than a `file:` URL, whose `pathname` is percent-encoded
 * and so breaks on any checkout with a space in its path.
 */
export const GATEWAY_DIR = join(import.meta.dirname, '..', '..', '..', '..', '.clientportal.gw');

/** The gateway's address; {@link setGatewayPort} makes `root/conf.yaml` listen on its port. */
export const GATEWAY_URL = IbkrAPI.URL_GATEWAY;

/** A spawned gateway plus the certificate identity its login browser is allowed to trust. */
export interface StartedGateway extends ChildProcess {
  readonly certificateSpki: string;
}

/**
 * Points IBKR's own config at the port this client talks to.
 *
 * IBKR ships `listenPort: 5000`, which macOS gives to AirPlay Receiver, so the gateway loses the
 * bind and reports `Server listen failed Address already in use` while still printing its startup
 * banner. Moving the port here rather than following the distribution keeps
 * {@link IbkrAPI.URL_GATEWAY} the one place the address is named.
 *
 * Rewritten on every start, so a gateway unpacked before this existed is corrected too.
 */
async function setGatewayPort(dir: string): Promise<void> {
  const config = join(dir, 'root', 'conf.yaml');
  const port = new globalThis.URL(GATEWAY_URL).port;
  const current = await readFile(config, 'utf8');
  const updated = current.replace(/^(\s*listenPort:\s*)\d+\s*$/m, `$1${port}`);

  if (updated === current && !new RegExp(`^\\s*listenPort:\\s*${port}\\s*$`, 'm').test(current)) {
    throw new Error(`"${config}" has no \`listenPort\` to point at "${GATEWAY_URL}".`);
  }

  await writeFile(config, updated);
}

/** Downloads and unpacks the gateway when it is not there yet, and points it at {@link GATEWAY_URL}. */
export async function ensureGateway(dir: string = GATEWAY_DIR): Promise<void> {
  if (!existsSync(join(dir, 'bin', 'run.sh'))) {
    console.info(`Downloading the Client Portal Gateway from ${GATEWAY_DOWNLOAD_URL}`);
    const response = await fetch(GATEWAY_DOWNLOAD_URL);

    if (!response.ok || !response.body) {
      throw new Error(`Could not download the gateway: ${response.status} ${response.statusText}.`);
    }

    await mkdir(dir, {recursive: true});
    const archive = join(dir, 'clientportal.gw.zip');
    await writeFile(archive, Readable.fromWeb(response.body));

    await run('unzip', ['-q', '-o', archive, '-d', dir]);
    await rm(archive);
  }

  await setGatewayPort(dir);
}

/** Starts the gateway and resolves once it answers, so a login is not attempted against a dead port. */
export async function startGateway(dir: string = GATEWAY_DIR): Promise<StartedGateway> {
  /*
   * Recheck at the process boundary, after a possible download. The launcher already refuses a
   * listener before downloading, but that can take long enough for another process to claim the
   * port. Treating that process's status response as our child's readiness would send credentials
   * to a service we did not start.
   */
  if (await isListening(GATEWAY_URL)) {
    throw new Error(
      `Refusing to start the IBKR gateway because "${GATEWAY_URL}" already has a listener. Stop the existing service before using automated login.`
    );
  }

  const certificateSpki = await configureManagedCertificate(dir);

  /*
   * `detached` puts the shell and the `java` it starts in one process group, which is what
   * {@link stopGateway} needs to take both down together.
   */
  const child = spawn('bash', ['bin/run.sh', 'root/conf.yaml'], {
    cwd: dir,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  child.stdout?.on('data', (chunk: Buffer) => process.stdout.write(`[gateway] ${chunk.toString()}`));
  child.stderr?.on('data', (chunk: Buffer) => process.stderr.write(`[gateway] ${chunk.toString()}`));

  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (await isListening(GATEWAY_URL)) {
      return Object.assign(child, {certificateSpki});
    }
    await delay(1_000);
  }

  stopGateway(child);
  throw new Error('The gateway did not start listening within 60s.');
}

/**
 * Whether anything is answering on the gateway's port yet.
 *
 * A 401 counts: the port being open is the question here, and the gateway answers every
 * `/iserver` call with one until somebody logs in. Only a transport failure means it is not up,
 * and {@link SimplifiedHttpError} reports that as status 0 — the interceptor drops Axios's
 * `ECONNREFUSED` code, so the status is the only thing left to read it from.
 */
async function isListening(gatewayUrl: string): Promise<boolean> {
  try {
    await new IbkrAPI({gatewayUrl}).getAuthStatus();
    return true;
  } catch (error) {
    return !(error instanceof SimplifiedHttpError) || error.status !== 0;
  }
}

/**
 * Takes down the gateway and the `java` it runs.
 *
 * IBKR's `run.sh` starts `java` as a child instead of `exec`-ing it, so signalling the shell alone
 * leaves Java reparented to PID 1, still holding the port, and the next run finds a stale gateway
 * answering. Signalling the negated pid reaches the whole process group instead.
 */
export function stopGateway(child: ChildProcess): void {
  if (child.pid === undefined) {
    return;
  }

  try {
    process.kill(-child.pid, 'SIGTERM');
  } catch {
    // Already gone, or never made it into a group of its own; the direct signal is the fallback.
    child.kill('SIGTERM');
  }
}

export const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
