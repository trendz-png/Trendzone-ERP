import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

const files = readdirSync('test').filter((f) => f.endsWith('.test.mjs')).sort();
let failed = 0;
for (const file of files) {
  console.log(`\n=== Running ${file} ===`);
  const res = spawnSync(process.execPath, ['--test', join('test', file)], { stdio: 'inherit' });
  if (res.status !== 0) {
    failed += 1;
    console.error(`FAILED: ${file} (exit ${res.status})`);
  }
}
process.exit(failed ? 1 : 0);
