/**
 * DEVELOPMENT FIXTURES ONLY. Every branch, user, product, price, tax rate and approval limit
 * here is invented test data and is labelled TEST. None of it is a confirmed business value.
 */
import { config } from './config';
import { hashPassword } from './common/crypto';
import { insert, one, pool, tx } from './common/db';

export const DEV_PASSWORD = 'Dev-only-Passw0rd!';

export async function seed(): Promise<boolean> {
  if (config.production) throw new Error('Fixtures must never be loaded into production');
  if (await one(pool, `SELECT 1 FROM users LIMIT 1`)) return false;
  const hash = await hashPassword(DEV_PASSWORD);
  await tx(async (db) => {
    const main = await insert(db, 'branches', { code: 'TEST-A', name: 'TEST Branch A' });
    const other = await insert(db, 'branches', { code: 'TEST-B', name: 'TEST Branch B' });
    await insert(db, 'units', { code: 'PCS', name: 'Pieces' });
    const tax = await insert(db, 'tax_categories', { code: 'TEST-TAX', name: 'TEST rate - not a real GST rate', gst_rate: '10' });
    for (const [sku, name, retail, wholesale, dealer] of [
      ['TEST-SKU-1', 'TEST Cushion', '500.00', '450.00', '400.00'],
      ['TEST-SKU-2', 'TEST Mattress', '8000.00', '7200.00', '6800.00'],
    ]) {
      await insert(db, 'products', {
        sku, name, tax_category_id: tax.id, unit_code: 'PCS', retail_price: retail, wholesale_price: wholesale, dealer_price: dealer,
      });
    }
    const user = async (email: string, fullName: string, role: string, branch: string) => {
      const row = await insert(db, 'users', { email, full_name: fullName, password_hash: hash });
      await insert(db, 'user_roles', { user_id: row.id, role_code: role });
      await insert(db, 'user_branches', { user_id: row.id, branch_id: branch });
    };
    await user('admin@test.local', 'TEST Admin', 'super_admin', main.id);
    await user('manager@test.local', 'TEST Sales Manager', 'sales_manager', main.id);
    await user('sales@test.local', 'TEST Sales Executive', 'sales_executive', main.id);
    await user('sales2@test.local', 'TEST Sales Executive Two', 'sales_executive', main.id);
    await user('other@test.local', 'TEST Manager Branch B', 'sales_manager', other.id);
    await user('gm@test.local', 'TEST General Manager', 'general_manager', main.id);
    await user('accounts@test.local', 'TEST Accountant', 'accountant', main.id);
    await insert(db, 'approval_rules', { doc_type: 'sales_order', role_code: 'sales_manager', max_amount: '100000', max_discount_pct: '10' });
    await insert(db, 'approval_rules', { doc_type: 'sales_order', role_code: 'general_manager', max_discount_pct: '30' });
  });
  return true;
}

if (require.main === module) {
  seed()
    .then((created) => console.log(created ? `TEST fixtures loaded. Password for all test users: ${DEV_PASSWORD}` : 'Users already exist; nothing loaded'))
    .finally(() => pool.end());
}
