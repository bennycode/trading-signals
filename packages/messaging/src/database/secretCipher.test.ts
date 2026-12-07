import {beforeEach, describe, expect, it} from 'vitest';
import {decryptSecret, encryptSecret, forgetKey} from './secretCipher.js';

describe('secretCipher', () => {
  beforeEach(() => {
    process.env.TYPEDTRADER_DB_ENCRYPTION_KEY = 'a key only this process knows';
    forgetKey();
  });

  it('reads back what it encrypted', () => {
    expect(decryptSecret(encryptSecret('PKTEST123/secret+value', 'apiKey'), 'apiKey')).toBe('PKTEST123/secret+value');
  });

  it('hides the secret in what it stores', () => {
    const stored = encryptSecret('PKTEST123', 'apiKey');
    expect(stored, 'the plain secret must not survive in the stored value').not.toContain('PKTEST123');
    expect(stored.startsWith('v1:'), 'the format is marked, so a later one can be told apart').toBe(true);
  });

  it('encrypts the same secret differently every time, so equal keys are not recognisable', () => {
    expect(encryptSecret('same', 'apiKey')).not.toBe(encryptSecret('same', 'apiKey'));
  });

  it('refuses a value another key encrypted', () => {
    const stored = encryptSecret('PKTEST123', 'apiKey');
    process.env.TYPEDTRADER_DB_ENCRYPTION_KEY = 'a different key';
    forgetKey();
    expect(() => decryptSecret(stored, 'apiKey')).toThrow();
  });

  it('refuses a value that belongs to another column, so a secret cannot be read as a key', () => {
    const stored = encryptSecret('SECRETVALUE456', 'apiSecret');
    expect(() => decryptSecret(stored, 'apiKey')).toThrow();
    expect(decryptSecret(stored, 'apiSecret'), 'its own column still reads it').toBe('SECRETVALUE456');
  });

  it('refuses a value that was never encrypted', () => {
    expect(() => decryptSecret('PKTEST123', 'apiKey')).toThrow('Stored secret is not encrypted');
  });

  it('refuses an encrypted value whose contents were changed', () => {
    const stored = encryptSecret('PKTEST123', 'apiKey');
    const raw = Buffer.from(stored.slice(3), 'base64');
    raw.writeUInt8(raw.readUInt8(raw.length - 1) ^ 0xff, raw.length - 1);
    expect(() => decryptSecret(`v1:${raw.toString('base64')}`, 'apiKey')).toThrow();
  });

  it('needs the environment variable', () => {
    delete process.env.TYPEDTRADER_DB_ENCRYPTION_KEY;
    forgetKey();
    expect(() => encryptSecret('PKTEST123', 'apiKey')).toThrow('TYPEDTRADER_DB_ENCRYPTION_KEY');
  });
});
