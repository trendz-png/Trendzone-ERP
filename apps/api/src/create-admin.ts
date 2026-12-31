/** Bootstraps the first administrator. Set ADMIN_EMAIL, ADMIN_NAME and ADMIN_PASSWORD. */
import { hashPassword } from './common/crypto';
import { audit } from './common/audit';
import { insert, one, pool, tx } from './common/db';

async function main() {
  const { ADMIN_EMAIL: email, ADMIN_NAME: name, ADMIN_PASSWORD: password } = process.env;
  if (!email || !name || !password || password.length < 12) {
    throw new Error('Set ADMIN_EMAIL, ADMIN_NAME and ADMIN_PASSWORD (12+ characters)');
  }
  if (await one(pool, `SELECT 1 FROM user_roles WHERE role_code = 'super_admin' LIMIT 1`)) {
    throw new Error('An administrator already exists');
  }
  const hash = await hashPassword(password);
  await tx(async (db) => {
    const user = await insert(db, 'users', { email, full_name: name, password_hash: hash, must_change_password: true });
    await insert(db, 'user_roles', { user_id: user.id, role_code: 'super_admin' });
    await audit(db, { id: null, email: 'bootstrap' }, 'user.create', 'user', user.id);
  });
  console.log('Administrator created');
}

main().finally(() => pool.end());
