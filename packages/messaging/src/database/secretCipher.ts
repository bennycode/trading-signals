import {createCipheriv, createDecipheriv, randomBytes, scryptSync} from 'node:crypto';

/**
 * Encrypts the broker credentials a row holds, so the database file can be read by anyone with the
 * disk but the keys in it cannot. `node:sqlite` has no encryption of its own, and SQLite accepts
 * `pragma key` without doing anything, so the secrets are encrypted one column at a time instead.
 */
const ALGORITHM = 'aes-256-gcm';

/** Marks a value as encrypted by this module, and which way, so a later format can be told apart. */
const PREFIX = 'v1:';

/** Separates this use of the key from any other, since the key itself is the secret. */
const SALT = 'typedtrader-account-secret';

const IV_BYTES = 12;
const TAG_BYTES = 16;

/** Derived once: scrypt is deliberately slow, and every row read would otherwise pay for it. */
let derived: Buffer | undefined;

function keyOf(): Buffer {
  if (!derived) {
    const secret = process.env.TYPEDTRADER_DB_ENCRYPTION_KEY;
    if (!secret) {
      throw new Error('TYPEDTRADER_DB_ENCRYPTION_KEY environment variable is required');
    }
    derived = scryptSync(secret, SALT, 32);
  }
  return derived;
}

/** Forgets the derived key, so a test can change the environment variable it came from. */
export function forgetKey(): void {
  derived = undefined;
}

/**
 * `field` is the column the value belongs to, bound into the encryption, so a half-restored file
 * cannot have a secret read as a key: moved to another column, the value no longer decrypts.
 */
export function encryptSecret(plain: string, field: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, keyOf(), iv);
  cipher.setAAD(Buffer.from(field, 'utf8'));
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
}

/**
 * Throws when the value was not written by {@link encryptSecret} for this field, or the key no
 * longer matches: a credential read wrongly would be sent to a broker, so it has to fail here.
 */
export function decryptSecret(stored: string, field: string): string {
  if (!stored.startsWith(PREFIX)) {
    throw new Error('Stored secret is not encrypted');
  }
  const raw = Buffer.from(stored.slice(PREFIX.length), 'base64');
  const decipher = createDecipheriv(ALGORITHM, keyOf(), raw.subarray(0, IV_BYTES));
  decipher.setAAD(Buffer.from(field, 'utf8'));
  decipher.setAuthTag(raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
  return decipher.update(raw.subarray(IV_BYTES + TAG_BYTES)).toString('utf8') + decipher.final('utf8');
}
