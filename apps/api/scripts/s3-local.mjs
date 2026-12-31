/**
 * Private S3-compatible service for development and testing without Docker (SeaweedFS).
 * Binds to 127.0.0.1 only and rejects anonymous requests. Credentials are generated locally.
 *
 *   npm run s3            start on http://127.0.0.1:8333, data in .data/s3
 */
import { spawn, execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const VERSION = '4.59';
const RELEASE = {
  url: `https://github.com/seaweedfs/seaweedfs/releases/download/${VERSION}/windows_amd64.zip`,
  sha256: '319d9bcf31f5b3bf011519c141a7670cb03db219240353c5a5703f72f8a94481',
};

/** Uses WEED_BINARY if set; otherwise downloads the pinned Windows build and verifies its checksum. */
export async function ensureBinary() {
  if (process.env.WEED_BINARY) return process.env.WEED_BINARY;
  const dir = join(root, '.tools', `seaweedfs-${VERSION}`);
  const binary = join(dir, 'weed.exe');
  if (existsSync(binary)) return binary;
  if (process.platform !== 'win32') throw new Error('Set WEED_BINARY to a SeaweedFS binary, or use docker compose');
  mkdirSync(dir, { recursive: true });
  console.log(`Downloading SeaweedFS ${VERSION} (about 55 MB)…`);
  const response = await fetch(RELEASE.url);
  if (!response.ok) throw new Error(`Download failed: ${response.status}`);
  const zip = Buffer.from(await response.arrayBuffer());
  if (createHash('sha256').update(zip).digest('hex') !== RELEASE.sha256) throw new Error('Checksum mismatch; nothing installed');
  const archive = join(dir, 'weed.zip');
  writeFileSync(archive, zip);
  execFileSync(join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-xf', archive, '-C', dir]);
  rmSync(archive);
  return binary;
}

/** Random development credentials, kept in the git-ignored .secrets folder. */
export function credentials() {
  const path = join(root, '.secrets', 's3-local.json');
  if (!existsSync(path)) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify({
      accessKeyId: randomBytes(10).toString('hex'), secretAccessKey: randomBytes(30).toString('base64url'),
    }), { mode: 0o600 });
  }
  return JSON.parse(readFileSync(path, 'utf8'));
}

const isFree = (port) => new Promise((done) => {
  const server = createServer().once('error', () => done(false)).listen(port, '127.0.0.1', () => server.close(() => done(true)));
});

/** SeaweedFS also listens on port+10000 for gRPC, so both must be free and valid. */
export async function freePort() {
  for (;;) {
    const port = 20000 + Math.floor(Math.random() * 20000);
    if ((await isFree(port)) && (await isFree(port + 10000))) return port;
  }
}

/** Starts the server and resolves once S3 answers. Data in `dir` survives restarts. */
export async function startS3({ dir, ports, stdio = 'ignore' }) {
  const binary = await ensureBinary();
  mkdirSync(dir, { recursive: true });
  const config = join(dir, 's3.json');
  const { accessKeyId, secretAccessKey } = credentials();
  writeFileSync(config, JSON.stringify({
    identities: [{ name: 'trendz', credentials: [{ accessKey: accessKeyId, secretKey: secretAccessKey }], actions: ['Admin', 'Read', 'Write', 'List', 'Tagging'] }],
  }), { mode: 0o600 });
  const child = spawn(binary, [
    'server', `-dir=${dir}`, '-ip=127.0.0.1', '-ip.bind=127.0.0.1', '-volume.max=5', '-master.volumeSizeLimitMB=100',
    `-master.port=${ports.master}`, `-volume.port=${ports.volume}`, '-filer', `-filer.port=${ports.filer}`,
    '-s3', `-s3.port=${ports.s3}`, `-s3.config=${config}`, '-s3.port.iceberg=0', '-s3.port.lance=0', '-master.telemetry=false',
  ], { stdio });
  const endpoint = `http://127.0.0.1:${ports.s3}`;
  for (let attempt = 0; attempt < 120; attempt += 1) {
    if (child.exitCode !== null) throw new Error(`Storage service exited with code ${child.exitCode}`);
    const answered = await fetch(endpoint).then(() => true, () => false);
    if (answered) return { endpoint, child, stop: () => new Promise((done) => { child.once('exit', done); child.kill(); }) };
    await new Promise((done) => setTimeout(done, 500));
  }
  child.kill();
  throw new Error('Storage service did not start within 60 seconds');
}

/** Creates the bucket if needed, retrying while the volume server is still registering. */
export async function ensureBucket(endpoint, bucket) {
  const { S3Client, CreateBucketCommand, HeadBucketCommand } = await import('@aws-sdk/client-s3');
  const client = new S3Client({ region: 'ap-south-1', endpoint, forcePathStyle: true, credentials: credentials() });
  for (let attempt = 0; ; attempt += 1) {
    try {
      await client.send(new HeadBucketCommand({ Bucket: bucket })).catch(() => client.send(new CreateBucketCommand({ Bucket: bucket })));
      return;
    } catch (error) {
      if (attempt > 30) throw error;
      await new Promise((done) => setTimeout(done, 1000));
    }
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const service = await startS3({ dir: join(root, '.data', 's3'), ports: { s3: 8333, filer: 8888, master: 9333, volume: 8340 } });
  await ensureBucket(service.endpoint, 'trendzone-dev');
  console.log(`S3-compatible storage on ${service.endpoint}, bucket trendzone-dev. Credentials: apps/api/.secrets/s3-local.json
Start the API with STORAGE_DRIVER=s3 S3_BUCKET=trendzone-dev S3_ENDPOINT=${service.endpoint} S3_SSE=none
and AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY from that file.`);
  process.on('SIGINT', () => service.child.kill());
  service.child.on('exit', (code) => process.exit(code ?? 0));
}
