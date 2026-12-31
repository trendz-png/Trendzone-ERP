/** Re-encrypts every authenticator secret with the first key in MFA_ENCRYPTION_KEYS. */
import { audit } from './common/audit';
import { pool, tx } from './common/db';
import { protectMfaSecrets } from './common/secrets';

tx(async (db) => {
  const changed = await protectMfaSecrets(db);
  await audit(db, { id: null, email: 'system:rotate-mfa-key' }, 'auth.mfa_key_rotated', 'user', null, 'success', null, { changed });
  return changed;
})
  .then((changed) => console.log(`Re-encrypted ${changed} authenticator secret(s)`))
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
