import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Db, pool, tx } from './common/db';
import { protectMfaSecrets } from './common/secrets';

/** Data steps that need application code; they commit or roll back together with their SQL file. */
const DATA_STEPS: Record<string, (db: Db) => Promise<unknown>> = {
  '002_phase1_completion.sql': protectMfaSecrets,
};

/** Applies each file in migrations/ once, in name order. Never edit an applied file. */
export async function migrate(): Promise<string[]> {
  const dir = join(__dirname, '..', 'migrations');
  await pool.query(`CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
  const applied: string[] = [];
  for (const name of (await readdir(dir)).filter((file) => file.endsWith('.sql')).sort()) {
    const sql = await readFile(join(dir, name), 'utf8');
    await tx(async (db) => {
      await db.query(`SELECT pg_advisory_xact_lock(727274)`);
      if ((await db.query(`SELECT 1 FROM schema_migrations WHERE name = $1`, [name])).rowCount) return;
      await db.query(sql);
      await DATA_STEPS[name]?.(db);
      await db.query(`INSERT INTO schema_migrations (name) VALUES ($1)`, [name]);
      applied.push(name);
    });
  }
  return applied;
}

if (require.main === module) {
  migrate()
    .then((applied) => console.log(applied.length ? `Applied: ${applied.join(', ')}` : 'Database is up to date'))
    .finally(() => pool.end());
}
