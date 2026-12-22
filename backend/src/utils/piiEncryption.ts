/**
 * Field-level encryption for PII profile columns (issue #1690).
 *
 * PII fields (phone, nationalId) are encrypted at rest with AES-256-GCM.
 * The key is sourced from the PII_ENCRYPTION_KEY environment variable (or a
 * secrets manager that injects it into the environment). Ciphertext is stored
 * as a self-describing string:
 *
 *   pii:v1:<keyId>:<iv-hex>:<authTag-hex>:<ciphertext-hex>
 *
 * The `keyId` allows key rotation: new writes use the current key, while
 * reads try the matching key from the keyring (PII_ENCRYPTION_KEYS) and fall
 * back to the legacy single key. See docs/PII_ENCRYPTION.md for the rotation
 * procedure.
 */
import crypto from 'crypto';

const PREFIX = 'pii:v1:';
const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;

export interface PiiKey {
  /** Key identifier embedded in ciphertext for rotation. */
  kid: string;
  /** 32-byte AES key. */
  key: Buffer;
}

/**
 * Derive a 32-byte AES key from an arbitrary-length secret using HKDF-SHA256.
 */
export function derivePiiKey(secret: string): Buffer {
  return Buffer.from(
    crypto.hkdfSync(
      'sha256',
      Buffer.from(secret, 'utf8'),
      Buffer.alloc(0),
      Buffer.from('stellarkraal-pii-encryption', 'utf8'),
      32
    )
  );
}

/**
 * Load the ordered PII keyring from the environment.
 *
 * Priority:
 *   1. PII_ENCRYPTION_KEYS — JSON array of { kid, secret } objects. The first
 *      entry is the current key used for new encryptions; all entries are
 *      tried when decrypting.
 *   2. PII_ENCRYPTION_KEY — single secret, exposed as kid="v1".
 *
 * Returns an empty array when neither is configured; callers must treat that
 * as a configuration error when PII is written or read.
 */
export function loadPiiKeys(): PiiKey[] {
  const raw = process.env.PII_ENCRYPTION_KEYS;
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed
          .filter(
            (entry): entry is { kid: string; secret: string } =>
              !!entry &&
              typeof (entry as { kid?: unknown }).kid === 'string' &&
              typeof (entry as { secret?: unknown }).secret === 'string'
          )
          .map((entry) => ({ kid: entry.kid, key: derivePiiKey(entry.secret) }));
      }
    } catch {
      // Fall through to the single-key configuration.
    }
  }
  const single = process.env.PII_ENCRYPTION_KEY;
  if (single) {
    return [{ kid: 'v1', key: derivePiiKey(single) }];
  }
  return [];
}

let keyring: PiiKey[] = loadPiiKeys();

/** Replace the in-process PII keyring (used after rotation / in tests). */
export function reloadPiiKeys(): void {
  keyring = loadPiiKeys();
}

/** True when a PII encryption key is configured. */
export function isPiiEncryptionConfigured(): boolean {
  return keyring.length > 0;
}

/** True when a value is already an encrypted PII ciphertext. */
export function isEncryptedPii(value: string): boolean {
  return value.startsWith(PREFIX);
}

/**
 * Encrypt a PII plaintext value with the current (first) key.
 * Returns the input unchanged when it is empty or already encrypted.
 */
export function encryptPii(plaintext: string): string {
  if (!plaintext || isEncryptedPii(plaintext)) return plaintext;
  const current = keyring[0];
  if (!current) {
    throw new Error('PII encryption key is not configured (set PII_ENCRYPTION_KEY)');
  }
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(ALGORITHM, current.key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${PREFIX}${current.kid}:${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
}

/**
 * Decrypt a PII ciphertext produced by {@link encryptPii}.
 * Plaintext values (legacy rows not yet migrated) are returned unchanged.
 */
export function decryptPii(value: string): string {
  if (!value || !isEncryptedPii(value)) return value;
  const parts = value.slice(PREFIX.length).split(':');
  if (parts.length !== 4) {
    throw new Error('Malformed PII ciphertext');
  }
  const [kid, ivHex, authTagHex, ciphertextHex] = parts;
  const candidates = keyring.filter((k) => k.kid === kid);
  const keys = candidates.length > 0 ? candidates : keyring;
  if (keys.length === 0) {
    throw new Error('PII encryption key is not configured (set PII_ENCRYPTION_KEY)');
  }
  let lastError: unknown;
  for (const candidate of keys) {
    try {
      const decipher = crypto.createDecipheriv(ALGORITHM, candidate.key, Buffer.from(ivHex, 'hex'));
      decipher.setAuthTag(Buffer.from(authTagHex, 'hex'));
      return (
        decipher.update(Buffer.from(ciphertextHex, 'hex')).toString('utf8') +
        decipher.final('utf8')
      );
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Failed to decrypt PII value');
}

/** PII profile fields that are encrypted at rest. */
export const PII_PROFILE_FIELDS = ['phone', 'nationalId'] as const;
export type PiiProfileField = (typeof PII_PROFILE_FIELDS)[number];

/**
 * Encrypt the PII fields of a profile update object, leaving other fields
 * untouched. Returns a new object.
 */
export function encryptProfilePii<T extends Record<string, unknown>>(profile: T): T {
  const out: Record<string, unknown> = { ...profile };
  for (const field of PII_PROFILE_FIELDS) {
    const value = out[field];
    if (typeof value === 'string' && value.length > 0) {
      out[field] = encryptPii(value);
    }
  }
  return out as T;
}

/**
 * Decrypt the PII fields of a stored profile object. Returns a new object.
 */
export function decryptProfilePii<T extends Record<string, unknown>>(profile: T): T {
  const out: Record<string, unknown> = { ...profile };
  for (const field of PII_PROFILE_FIELDS) {
    const value = out[field];
    if (typeof value === 'string' && value.length > 0) {
      out[field] = decryptPii(value);
    }
  }
  return out as T;
}
