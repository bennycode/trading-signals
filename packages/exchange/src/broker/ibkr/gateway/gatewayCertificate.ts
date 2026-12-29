import {spawn} from 'node:child_process';
import {createHash, randomBytes, X509Certificate} from 'node:crypto';
import {chmod, readFile, rm, writeFile} from 'node:fs/promises';
import {join} from 'node:path';

/**
 * Gives this launch a private certificate and returns Chromium's SHA-256 SPKI allow-list value.
 *
 * The downloaded certificate cannot identify our process: every installation receives the same
 * keystore and its password is in conf.yaml. A fresh key makes a process that wins the port race
 * fail Chromium's TLS check before the login DOM receives credentials. The directory is private
 * before key generation, so another local principal cannot copy the generated private key.
 */
export async function configureManagedCertificate(dir: string): Promise<string> {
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

export async function run(command: string, args: string[]): Promise<void> {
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
