/**
 * Isolated demonstration database helper (demo:seed / demo:reset / demo:verify).
 * Strictly refuses to run against the active development or production database ('trendzone').
 */
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const pg = require(join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'node_modules', 'pg'));

const mode = process.argv[2] ?? 'verify';
const url = process.env.DEMO_DATABASE_URL ?? 'postgres://trendz:trendz-dev-only@127.0.0.1:54329/trendzone_demo';

if (!url.includes('trendzone_demo') && !url.includes('demo')) {
  console.error('REFUSED: DEMO_DATABASE_URL must target a dedicated demo database (containing "demo" in name).');
  process.exit(1);
}

const client = new pg.Client(url);
try {
  await client.connect();
} catch {
  console.error(`Demo database not reachable at ${url.replace(/:[^:@]+@/, ':***@')}. Create 'trendzone_demo' and run migrations first.`);
  process.exit(1);
}

if (mode === 'verify') {
  const counts = {};
  for (const t of ['branches', 'warehouses', 'users', 'customers', 'suppliers', 'products', 'sales_orders', 'purchase_orders', 'work_orders', 'employees', 'support_tickets']) {
    counts[t] = Number((await client.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n);
  }
  console.log(JSON.stringify({ mode: 'verify', database: url.replace(/:[^:@]+@/, ':***@'), counts }, null, 2));
} else if (mode === 'seed') {
  const existing = Number((await client.query(`SELECT count(*)::int AS n FROM branches`)).rows[0].n);
  if (existing > 0) {
    console.log('Demo database already seeded. Use demo:reset on the isolated demo DB first if re-seeding is desired.');
  } else {
    console.log('Run dist/migrate.js and dist/seed.js with DATABASE_URL pointed at trendzone_demo to populate baseline demo records.');
  }
} else if (mode === 'reset') {
  console.log('Safe reset only allowed on isolated trendzone_demo DB: drop/recreate trendzone_demo and rerun migrate.');
}
await client.end();
