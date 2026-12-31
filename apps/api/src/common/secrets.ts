/**
 * Encryption of authenticator secrets at rest (compact JWE, AES-256-GCM, via `jose`).
 * Keys never enter the database. MFA_ENCRYPTION_KEYS is `id:base64url32bytes[,id:key]`; the first
 * entry encrypts, every entry can decrypt, which allows rotation without downtime.
 */
import { CompactEncrypt, compactDecrypt } from 'jose';
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { config } from '../config';
import { Db, rows } from './db';

/** Development convenience only: a random key kept in a git-ignored file outside the database folder. */
function developmentKeys(): string {
  const path = config.devKeyFile;
  try {
    return readFileSync(path, 'utf8').trim();
  } catch (error: any) {
    if (error.code !== 'ENOENT') throw error;
  }
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `dev1:${randomBytes(32).toString('base64url')}`, { flag: 'wx', mode: 0o600 });
  return readFileSync(path, 'utf8').trim();
}

export function parseKeys(value: string): { id: string; key: Buffer }[] {
  const keys = value.split(',').map((entry) => {
    const [id, encoded] = entry.trim().split(':');
    const key = Buffer.from(encoded ?? '', 'base64url');
    if (!id || key.length !== 32) throw new Error('MFA_ENCRYPTION_KEYS entries must be id:<32 random bytes, base64url>');
    return { id, key };
  });
  if (new Set(keys.map((k) => k.id)).size !== keys.length) throw new Error('MFA_ENCRYPTION_KEYS ids must be unique');
  return keys;
}

const keyRing = () => parseKeys(config.mfaKeys ?? developmentKeys());

export const isEncrypted = (value: string) => value.split('.').length === 5;

/** The user id is bound into the authenticated header so a ciphertext cannot be moved to another account. */
export async function encryptSecret(secret: string, userId: string): Promise<string> {
  const [active] = keyRing();
  return new CompactEncrypt(Buffer.from(secret))
    .setProtectedHeader({ alg: 'dir', enc: 'A256GCM', kid: active.id, sub: userId })
    .encrypt(active.key);
}

export async function decryptSecret(value: string, userId: string): Promise<string> {
  const keys = keyRing();
  const { plaintext, protectedHeader } = await compactDecrypt(value, async (header) => {
    const match = keys.find((k) => k.id === header.kid);
    if (!match) throw new Error(`No MFA encryption key with id "${header.kid}" is configured`);
    return match.key;
  }, { keyManagementAlgorithms: ['dir'], contentEncryptionAlgorithms: ['A256GCM'] });
  if (protectedHeader.sub !== userId) throw new Error('Authenticator secret does not belong to this user');
  return Buffer.from(plaintext).toString();
}

/** Encrypts plaintext secrets and re-encrypts ones written with a retired key. Safe to repeat. */
export async function protectMfaSecrets(db: Db): Promise<number> {
  const activeId = keyRing()[0].id;
  let changed = 0;
  for (const user of await rows(db, `SELECT id, mfa_secret FROM users WHERE mfa_secret IS NOT NULL FOR UPDATE`)) {
    let secret: string = user.mfa_secret;
    if (isEncrypted(secret)) {
      const { kid } = JSON.parse(Buffer.from(secret.split('.')[0], 'base64url').toString());
      if (kid === activeId) continue;
      secret = await decryptSecret(secret, user.id);
    }
    await db.query(`UPDATE users SET mfa_secret = $2 WHERE id = $1`, [user.id, await encryptSecret(secret, user.id)]);
    changed += 1;
  }
  return changed;
}
