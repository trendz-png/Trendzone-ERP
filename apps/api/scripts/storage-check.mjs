/** Exercises the API against a real private S3-compatible service. Run with `npm run test:storage`. */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { credentials, ensureBucket, freePort, startS3 } from './s3-local.mjs';
import { call, ctx, customer, fileForm, getOrder, newOrder, start, stop } from '../test/harness.mjs';

const bucket = 'trendzone-test';
const pdf = Buffer.from('%PDF-1.4 TEST purchase order');
let dir, ports, service, order, fileId;

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'trendz-s3-'));
  ports = { s3: await freePort(), filer: await freePort(), master: await freePort(), volume: await freePort() };
  service = await startS3({ dir, ports });
  await ensureBucket(service.endpoint, bucket);
  const { accessKeyId, secretAccessKey } = credentials();
  Object.assign(process.env, {
    STORAGE_DRIVER: 's3', S3_BUCKET: bucket, S3_ENDPOINT: service.endpoint,
    // This local service has no key management configured, so no encryption header is sent here.
    S3_SSE: 'none',
    AWS_ACCESS_KEY_ID: accessKeyId, AWS_SECRET_ACCESS_KEY: secretAccessKey,
  });
  await start();
  const c = await customer('sales');
  order = await newOrder('sales', c.id);
});

after(async () => {
  await stop();
  await service?.stop();
  if (dir) await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
});

const upload = () => call('sales', 'POST', `/sales-orders/${order.id}/attachments`, fileForm(pdf, 'po.pdf', { kind: 'customer_po' }));
const download = (who = 'sales') => call(who, 'GET', `/sales-orders/${order.id}/attachments/${fileId}`);

test('uploads privately and returns the same bytes to an authorised user', async () => {
  const uploaded = await upload();
  assert.equal(uploaded.status, 201, JSON.stringify(uploaded.data));
  fileId = uploaded.data.id;
  const file = await download();
  assert.equal(file.status, 200);
  assert.deepEqual(file.data, pdf);
});

test('denies unrelated users and anonymous access, including directly on the bucket', async () => {
  assert.equal((await download('other')).status, 404);
  assert.equal((await download(null)).status, 401);
  const { rows } = await ctx.pool.query('SELECT storage_key FROM attachments WHERE id = $1', [fileId]);
  assert.equal((await fetch(`${service.endpoint}/${bucket}/${rows[0].storage_key}`)).status, 403);
  assert.equal((await fetch(`${service.endpoint}/${bucket}`)).status, 403);
});

test('reports a storage outage without recording a file, and files survive a restart', async () => {
  await service.stop();
  const failed = await upload();
  assert.equal(failed.status, 503);
  assert.equal((await download()).status, 503);
  assert.equal((await getOrder('sales', order.id)).attachments.length, 1);

  service = await startS3({ dir, ports });
  await ensureBucket(service.endpoint, bucket);
  let file;
  for (let attempt = 0; attempt < 30 && file?.status !== 200; attempt += 1) {
    await new Promise((done) => setTimeout(done, 1000));
    file = await download();
  }
  assert.equal(file.status, 200);
  assert.deepEqual(file.data, pdf);
});
