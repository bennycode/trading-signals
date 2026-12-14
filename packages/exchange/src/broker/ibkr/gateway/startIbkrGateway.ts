import {spawn, type ChildProcess} from 'node:child_process';
import {createHash, randomBytes, X509Certificate} from 'node:crypto';
import {existsSync} from 'node:fs';
import {chmod, mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {Readable} from 'node:stream';
import {IbkrAPI} from '../api/IbkrAPI.js';
import {SimplifiedHttpError} from '../../../util/SimplifiedHttpError.js';
import {isAuthenticated, loginToIbkrGateway} from './loginToIbkrGateway.js';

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

/** Re-checked this often; a lapsed session is logged in again. */
const MAINTENANCE_INTERVAL_MS = 60_000;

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
 * Gives this launch a private certificate and returns Chromium's SHA-256 SPKI allow-list value.
 *
 * The downloaded certificate cannot identify our process: every installation receives the same
 * keystore and its password is in conf.yaml. A fresh key makes a process that wins the port race
 * fail Chromium's TLS check before the login DOM receives credentials. The directory is private
 * before key generation, so another local principal cannot copy the generated private key.
 */
async function configureManagedCertificate(dir: string): Promise<string> {
  const rootDir = join(dir, 'root');
  const certificateFileName = '.managed-gateway.jks';
  const certificatePath = join(rootDir, certificateFileName);
  const password = randomBytes(24).toString('base64url');

  await chmod(rootDir, 0o700);
  await rm(certificatePath, {force: true});
  await run('keytool', [
    '-genkeypair',
    '-alias',
    'managed-gateway',
    '-keyalg',
    'RSA',
    '-keysize',
    '2048',
    '-validity',
    '2',
    '-dname',
    'CN=localhost',
    '-ext',
    'SAN=DNS:localhost,IP:127.0.0.1',
    '-storetype',
    'JKS',
    '-keystore',
    certificatePath,
    '-storepass',
    password,
    '-keypass',
    password,
    '-noprompt',
  ]);
  await chmod(certificatePath, 0o600);

  const certificatePem = await runWithOutput('keytool', [
    '-exportcert',
    '-rfc',
    '-alias',
    'managed-gateway',
    '-keystore',
    certificatePath,
    '-storepass',
    password,
  ]);
  const publicKey = new X509Certificate(certificatePem).publicKey.export({format: 'der', type: 'spki'});
  const certificateSpki = createHash('sha256').update(publicKey).digest('base64');

  const configPath = join(rootDir, 'conf.yaml');
  const current = await readFile(configPath, 'utf8');
  const withCertificate = replaceRequiredConfig(current, 'sslCert', certificateFileName, configPath);
  const updated = replaceRequiredConfig(withCertificate, 'sslPwd', password, configPath);
  await writeFile(configPath, updated);

  return certificateSpki;
}

function replaceRequiredConfig(config: string, key: string, value: string, configPath: string): string {
  const pattern = new RegExp(`^(\\s*${key}:\\s*).*$`, 'm');
  if (!pattern.test(config)) {
    throw new Error(`"${configPath}" has no \`${key}\` to configure the managed gateway certificate.`);
  }
  return config.replace(pattern, `$1${value}`);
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

const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

async function run(command: string, args: string[]): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, {stdio: 'inherit'});
    child.on('error', reject);
    child.on('exit', code => (code === 0 ? resolve() : reject(new Error(`${command} exited with ${code}.`))));
  });
}

async function runWithOutput(command: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {stdio: ['ignore', 'pipe', 'inherit']});
    const output: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => output.push(chunk));
    child.on('error', reject);
    child.on('exit', code =>
      code === 0
        ? resolve(Buffer.concat(output).toString('utf8'))
        : reject(new Error(`${command} exited with ${code}.`))
    );
  });
}

/**
 * Starts the gateway, logs in, and keeps the session alive until interrupted.
 *
 * The session lapses roughly daily and IBKR then sends a fresh push, so this stays in the
 * foreground: it is a thing a human is expected to be near, not a daemon.
 */
export async function runGateway(options: {
  account: string;
  paper?: boolean | undefined;
  password: string;
  twoFactorMethod?: string | undefined;
}) {
  await ensureGateway();
  const child = await startGateway();

  const shutdown = () => {
    stopGateway(child);
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  // Without this a thrown login leaves the Java process running with nothing supervising it.
  process.on('uncaughtException', error => {
    console.error(error);
    shutdown();
  });

  const logIn = async () => {
    /*
     * A paper login carries no second factor, so telling somebody to wait for a push would have
     * them watching a phone that never buzzes while the login has already finished.
     */
    console.info(
      options.paper
        ? 'No session, logging in.'
        : 'No session, logging in. Approve the push on your phone when it arrives.'
    );
    await loginToIbkrGateway({
      account: options.account,
      certificateSpki: child.certificateSpki,
      gatewayUrl: GATEWAY_URL,
      paper: options.paper,
      password: options.password,
      screenshotPath: join(GATEWAY_DIR, '..', '.gateway-outputs', `login-failed-${Date.now()}.png`),
      twoFactorMethod: options.twoFactorMethod,
    });
    console.info('Authenticated.');
  };

  /*
   * Only when there is no session. A gateway left running from earlier is often still logged in,
   * and logging in again would send a push for nothing.
   */
  if (await isAuthenticated(GATEWAY_URL)) {
    console.info('Already authenticated, keeping the existing session.');
  } else {
    await logIn();
  }

  // Nothing here is a retry loop against IBKR: a lapsed session is logged in again, a live one is left alone.
  for (;;) {
    await delay(MAINTENANCE_INTERVAL_MS);

    if (!(await isAuthenticated(GATEWAY_URL))) {
      await logIn().catch((error: unknown) => {
        console.error('Login failed, retrying at the next check:', error instanceof Error ? error.message : error);
      });
    }
  }
}
