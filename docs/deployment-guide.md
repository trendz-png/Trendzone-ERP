# TrendzOne ERP — Production Deployment, Backup & Rollback Guide

> **Not yet deployed.** Do not alter `trendzcomfortz.in`, DNS, or live infrastructure until client UAT sign-off and external credentials are supplied.

## 1. Environments
- **Development**: local Node 22 + embedded PostgreSQL (`npm run db`) + local file storage (`apps/api/.data`) + outbox mail.
- **Staging**: isolated server running `deploy/docker-compose.prod.yml` with staging secrets, staging S3 bucket, and test SMTP.
- **Production**: dedicated managed PostgreSQL, private S3-compatible bucket (encryption at rest + public access blocked), SMTP, HTTPS/TLS via Nginx or cloud load balancer, and external secret store for `MFA_ENCRYPTION_KEYS`.

## 2. First-Time Deployment Steps
1. Provision secrets (`DATABASE_URL`, `WEB_ORIGIN`, `S3_*`, `AWS_*`, `MFA_ENCRYPTION_KEYS`, `SMTP_URL`, `MAIL_FROM`). Never commit `.env`.
2. Build and start services: `docker compose -f deploy/docker-compose.prod.yml up -d --build`.
3. Run database migrations once: `docker compose -f deploy/docker-compose.prod.yml exec api node apps/api/dist/migrate.js`.
4. Create the initial administrator (never run `seed` in production): set `ADMIN_EMAIL`, `ADMIN_NAME`, `ADMIN_PASSWORD` and run `node apps/api/dist/create-admin.js`.
5. Verify `/api/health` returns `{"status":"ok"}` and enforce HTTPS + HSTS before opening access.

## 3. Automated Backups & Restore
- **Daily backup**: `pg_dump -Fc "$DATABASE_URL" > "trendzone-$(date +%F).dump"` stored encrypted off-host alongside a versioned S3 bucket backup and `MFA_ENCRYPTION_KEYS` backup.
- **Restore test (isolated target)**: `pg_restore --no-owner --dbname="$RESTORE_DB_URL" trendzone-YYYY-MM-DD.dump`, verify `schema_migrations`, row counts, stock balances, journal balance (`sum(debit) = sum(credit)`), and file downloads.

## 4. Rollback Procedure
1. Stop incoming traffic at Nginx / load balancer.
2. Restore the previous container image tag (`api` and `web`).
3. Only restore the database dump if an incompatible schema change occurred (migrations 001–007 are strictly additive).
4. Re-check `/api/health`, sign-in, and key workflows before reopening traffic.
