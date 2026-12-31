/** Starts the built API on a throwaway PostgreSQL database with TEST fixtures. */
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';

export const require = createRequire(import.meta.url);
export const users = {};
export const ctx = {};
export const terms = { dueDate: '2027-02-01', paymentTerms: 'TEST 30 days', deliveryAddress: 'TEST address' };

const freePort = () => new Promise((resolve) => {
  const server = createServer().listen(0, () => {
    const { port } = server.address();
    server.close(() => resolve(port));
  });
});

export async function start(apiPort = 0, env = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'trendz-test-'));
  const port = await freePort();
  const pg = new EmbeddedPostgres({
    databaseDir: join(dir, 'pg'), port, user: 'test', password: 'test', persistent: false,
    initdbFlags: ['--encoding=UTF8', '--locale=C'], onLog: () => {}, onError: () => {},
  });
  await pg.initialise();
  await pg.start();
  await pg.createDatabase('test');
  Object.assign(process.env, {
    DATABASE_URL: `postgres://test:test@localhost:${port}/test`,
    STORAGE_DIR: join(dir, 'files'),
    MFA_DEV_KEY_FILE: join(dir, 'mfa-keys'),
    MAIL_OUTBOX_DIR: join(dir, 'outbox'),
    REQUIRE_VALIDATED_TAX: 'true',
    ...env,
  });

  await require('../dist/migrate').migrate();
  const { seed, DEV_PASSWORD } = require('../dist/seed');
  await seed();
  const { pool } = require('../dist/common/db');
  const app = await require('../dist/app').createApp();
  await app.listen(apiPort, '127.0.0.1');
  Object.assign(ctx, { dir, pg, app, pool, password: DEV_PASSWORD, base: `http://127.0.0.1:${app.getHttpServer().address().port}` });

  for (const name of ['admin', 'manager', 'sales', 'sales2', 'other', 'gm', 'accounts']) {
    users[name] = await signIn(`${name}@test.local`, DEV_PASSWORD);
  }
  const lookups = await ok('admin', 'GET', '/masters/lookups');
  Object.assign(ctx, {
    lookups,
    branchA: lookups.branches.find((b) => b.code === 'TEST-A').id,
    products: await ok('sales', 'GET', '/masters/products'),
  });
}

export async function stop() {
  try {
    const server = ctx.app?.getHttpServer?.();
    if (server?.closeAllConnections) server.closeAllConnections();
    if (server?.closeIdleConnections) server.closeIdleConnections();
    await ctx.app?.close();
  } finally {
    try { await ctx.pool?.end(); } finally {
      try { await ctx.pg?.stop(); } finally {
        if (ctx.dir) await rm(ctx.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      }
    }
  }
}

export async function call(who, method, path, body, headers = {}) {
  const form = body instanceof FormData;
  const response = await fetch(`${ctx.base}/api${path}`, {
    method,
    headers: {
      'x-requested-with': 'trendzone',
      ...(body && !form ? { 'content-type': 'application/json' } : {}),
      ...(who ? { cookie: users[who] } : {}),
      ...headers,
    },
    body: form ? body : body && JSON.stringify(body),
  });
  const data = response.headers.get('content-type')?.includes('json') ? await response.json() : Buffer.from(await response.arrayBuffer());
  return { status: response.status, data, cookie: response.headers.get('set-cookie')?.split(';')[0] };
}

export async function ok(...args) {
  const result = await call(...args);
  assert.ok(result.status < 300, `${args[1]} ${args[2]} -> ${result.status} ${JSON.stringify(result.data)}`);
  return result.data;
}

export async function signIn(email, password) {
  const login = await call(undefined, 'POST', '/auth/login', { email, password });
  assert.equal(login.status, 201, `sign-in failed for ${email}`);
  return login.cookie;
}

export const customer = (who, channel = 'retail', extra = {}) =>
  ok(who, 'POST', '/customers', { name: `TEST ${channel} customer`, channel, branchId: ctx.branchA, ...extra });
export const newOrder = (who, customerId, quantity = '10', extra = {}, headers) =>
  ok(who, 'POST', '/sales-orders',
    { customerId, priceMode: 'exclusive', ...terms, lines: [{ productId: ctx.products[0].id, quantity }], ...extra }, headers);
export const getOrder = (who, id) => ok(who, 'GET', `/sales-orders/${id}`);
export const act = (who, order, action, remarks) =>
  call(who, 'POST', `/sales-orders/${order.id}/${action}`, { version: order.version, remarks });

export const fileForm = (content, name, fields = {}) => {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.append(key, value);
  form.append('file', new Blob([content]), name);
  return form;
};

export const validateTax = async () => {
  for (const tax of await ok('accounts', 'GET', '/masters/tax-categories')) {
    await ok('accounts', 'PATCH', `/masters/tax-categories/${tax.id}/validation`, { validated: true });
  }
};
