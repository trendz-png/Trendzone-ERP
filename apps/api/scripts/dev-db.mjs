// Development-only PostgreSQL, stored in apps/api/.data. Staging and production use a managed server.
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import EmbeddedPostgres from 'embedded-postgres';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', '.data', 'pg');
const port = Number(process.env.DEV_DB_PORT ?? 54329);
const pg = new EmbeddedPostgres({
  databaseDir: dir,
  port,
  user: 'trendz',
  password: 'trendz-dev-only',
  persistent: true,
  initdbFlags: ['--encoding=UTF8', '--locale=C'],
});

const fresh = !existsSync(join(dir, 'PG_VERSION'));
if (fresh) await pg.initialise();
await pg.start();
if (fresh) await pg.createDatabase('trendzone');
console.log(`Development PostgreSQL ready on port ${port}. Press Ctrl+C to stop.`);

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, async () => {
    await pg.stop();
    process.exit(0);
  });
}
