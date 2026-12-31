# TrendzOne ERP

ERP for Trendz Comfortz, developed by VGM Software. Phase 1 (CRM, sales orders, approval and master data) and Phase 2 (Purchasing, Inventory, approved BOM shortage dependency and 3-way invoice matching) are built and tested locally; neither is client-approved or production ready. See [docs/requirements.md](docs/requirements.md), [docs/er-diagram.md](docs/er-diagram.md), and [docs/permissions.md](docs/permissions.md).

- `apps/api`: NestJS REST API and PostgreSQL migrations
- `apps/web`: Next.js web app
- `e2e`: Playwright browser tests

## Run locally

Needs Node 22 or later. No PostgreSQL install is needed: `npm run db` runs a project-local one.

```powershell
npm install
npm run db          # keep running in its own terminal
npm run migrate     # also after pulling new migrations
npm run seed        # TEST data only
npm run dev:api     # second terminal, port 4100
npm run dev:web     # third terminal, port 3100
```

Open http://localhost:3100. API documentation is at http://localhost:4100/api/docs.

### Test users

All use the password `Dev-only-Passw0rd!`.

| Email (`@test.local`) | Role |
| --- | --- |
| `sales`, `sales2` | Sales executive |
| `manager` | Sales manager (approves up to ₹1,00,000 and 10% discount) |
| `gm` | General manager |
| `accounts` | Accountant |
| `admin` | Super admin (no access to sales data, by design) |
| `other` | Sales manager in a second branch |

Try it: as `sales`, create a customer and an order, attach a PO and submit. Sign in as `manager` and approve it from **Approvals**.

All branches, prices, limits and the 10% tax rate in the seed are invented.

## Check

```powershell
npm run typecheck
npm run lint
npm run build
npm test              # API tests; starts its own temporary database
npm run test:storage  # S3 upload, denial, outage and restart checks
npm run test:e2e      # browser tests; needs Microsoft Edge
```

The tests use temporary databases and files, not your development data. `test:storage` downloads SeaweedFS (about 55 MB, checksum verified) on first use on Windows; elsewhere set `WEED_BINARY`.

## File storage

By default files are kept in `apps/api/.data`. To use S3-compatible storage locally, run `npm run s3` and start the API with the variables it prints.

## Docker (optional)

[docker-compose.yml](docker-compose.yml) provides PostgreSQL, S3-compatible storage and a mail catcher. **It has not been run yet.** Set `POSTGRES_PASSWORD`, `S3_ACCESS_KEY` and `S3_SECRET_KEY` in a git-ignored `.env` file, run `docker compose up -d`, then give the API these services through environment variables (see [.env.example](.env.example)).

## Password recovery

**Forgotten password?** on the sign-in page sends a single-use link. In development the message is written to `apps/api/.data/outbox`; set `MAIL_TRANSPORT=smtp`, `SMTP_URL` and `MAIL_FROM` for real delivery. An administrator can also set a temporary password under **Administration**.

## Authenticator (MFA) keys

Authenticator secrets are encrypted with `MFA_ENCRYPTION_KEYS`, kept outside the database and its backups. In development a key is generated in `apps/api/.secrets/mfa-keys`; keep that file with your development database.

**Upgrading:** `npm run migrate` encrypts existing secrets in the same transaction. Set the key first and back up the database; users keep their authenticator entries.

**Rotating a key:**

1. Set `MFA_ENCRYPTION_KEYS=new:<key>,old:<key>` and restart the API.
2. Run `npm run rotate-mfa-key` with the same variables.
3. Remove the old entry and restart. Keep the old key as long as you keep database backups that use it.

**Recovery:** restore the key from your secret store. If it is lost, the secrets cannot be recovered: an administrator uses **Reset authenticator** for each user, who then enrols again. If no administrator can sign in, a database operator must clear one administrator's enrolment directly (this is not recorded in the application audit, so record it elsewhere):

```sql
UPDATE users SET mfa_enabled = false, mfa_secret = NULL WHERE email = '<administrator email>';
```

## Production

Not ready for production; see the gaps in [docs/requirements.md](docs/requirements.md). Settings are listed in [.env.example](.env.example). The app does not read `.env` files by itself: set the variables in the environment. `npm run create-admin` creates an administrator from `ADMIN_EMAIL`, `ADMIN_NAME` and `ADMIN_PASSWORD`. Never run `npm run seed` there.
