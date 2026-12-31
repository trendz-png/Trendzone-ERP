/** Starts a throwaway database, the API and a production web build for the browser tests. */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { start, stop, validateTax } from '../apps/api/test/harness.mjs';

const WEB_PORT = '3310';
const API_PORT = 4310;
const webDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'apps', 'web');

export default async function setup() {
  const outbox = await mkdtemp(join(tmpdir(), 'trendz-e2e-outbox-'));
  process.env.E2E_OUTBOX = outbox;
  await start(API_PORT, { MAIL_OUTBOX_DIR: outbox, WEB_ORIGIN: `http://127.0.0.1:${WEB_PORT}` });
  await validateTax();

  const next = createRequire(join(webDir, 'package.json')).resolve('next/dist/bin/next');
  const options = { cwd: webDir, env: { ...process.env, NODE_ENV: 'production', NEXT_DIST_DIR: '.next-e2e', API_URL: `http://127.0.0.1:${API_PORT}` } };
  // Next points these files at its build directory; put them back afterwards.
  const rewritten = await Promise.all(['tsconfig.json', 'next-env.d.ts'].map(async (name) =>
    [join(webDir, name), await readFile(join(webDir, name), 'utf8').catch(() => undefined)]));
  const restore = () => Promise.all(rewritten.map(([path, content]) => content !== undefined && writeFile(path, content)));
  const build = spawnSync(process.execPath, [next, 'build'], { ...options, encoding: 'utf8' });
  await restore();
  if (build.status !== 0) {
    await stop();
    throw new Error(`Web build failed:\n${build.stdout}\n${build.stderr}`);
  }
  const web = spawn(process.execPath, [next, 'start', '-p', WEB_PORT, '-H', '127.0.0.1'], { ...options, stdio: 'ignore' });

  const teardown = async () => {
    web.kill();
    await restore();
    await stop();
    await rm(outbox, { recursive: true, force: true });
  };
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (await fetch(`http://127.0.0.1:${WEB_PORT}/login`).then((r) => r.ok, () => false)) return teardown;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  await teardown();
  throw new Error('The web server did not start');
}
