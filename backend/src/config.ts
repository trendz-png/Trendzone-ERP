import { resolve } from 'node:path';

const env = process.env;
const production = env.NODE_ENV === 'production';

function required(name: string, devDefault: string): string {
  const value = env[name];
  if (value) return value;
  if (production) throw new Error(`${name} must be set in production`);
  return devDefault;
}

const storageDriver = required('STORAGE_DRIVER', 'local');
if (production && storageDriver !== 's3') throw new Error('Production requires STORAGE_DRIVER=s3');

const mailTransport = required('MAIL_TRANSPORT', 'outbox');
if (production && mailTransport !== 'smtp') throw new Error('Production requires MAIL_TRANSPORT=smtp');
if (production && !env.MFA_ENCRYPTION_KEYS) throw new Error('MFA_ENCRYPTION_KEYS must be set in production');

export const config = {
  production,
  mfaKeys: env.MFA_ENCRYPTION_KEYS,
  devKeyFile: resolve(env.MFA_DEV_KEY_FILE ?? '.secrets/mfa-keys'),
  mailTransport,
  smtpUrl: env.SMTP_URL,
  mailFrom: env.MAIL_FROM ?? 'TrendzOne ERP <no-reply@trendzone.local>',
  outboxDir: resolve(env.MAIL_OUTBOX_DIR ?? '.data/outbox'),
  resetTokenMinutes: Number(env.RESET_TOKEN_MINUTES ?? 30),
  port: Number(env.PORT ?? 4100),
  databaseUrl: required('DATABASE_URL', 'postgres://trendz:trendz-dev-only@localhost:54329/trendzone'),
  webOrigin: required('WEB_ORIGIN', 'http://localhost:3100'),
  sessionHours: Number(env.SESSION_HOURS ?? 8),
  sessionIdleMinutes: Number(env.SESSION_IDLE_MINUTES ?? 30),
  requirePrivilegedMfa: env.REQUIRE_PRIVILEGED_MFA === 'false' ? false : (production || env.REQUIRE_PRIVILEGED_MFA === 'true'),
  requireValidatedTax: production || env.REQUIRE_VALIDATED_TAX === 'true',
  storageDriver,
  storageDir: resolve(env.STORAGE_DIR ?? '.data/files'),
  s3Bucket: env.S3_BUCKET ?? '',
  s3Endpoint: env.S3_ENDPOINT,
  s3Region: env.S3_REGION ?? 'ap-south-1',
  /** Server-side encryption header. `none` is for local test services that do not support it. */
  s3Sse: env.S3_SSE ?? 'AES256',
  maxUploadBytes: Number(env.MAX_UPLOAD_BYTES ?? 10 * 1024 * 1024),
};
