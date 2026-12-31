# Progress and resume notes

## State: Phase 6 complete (tested locally; stopped before Phase 7 deployment/UAT)

Built and verified in this run:
- Migration `007_cms_portals_support.sql` applied cleanly (additive only; adds `cms_pages`, `cms_revisions`, `cms_media`, public catalogue columns on `products`, `portal_memberships`, `support_tickets`, `support_messages`, `notification_deliveries`, numbering rules, and Phase 6 roles/RBAC).
- Implemented `apps/api/src/modules/phase6.ts` (7 controllers covering `CMS-01`, `CMS-02`, `EXT-01..03`, `SVC-01`, `NTF-01`), registered in `app.ts`.
- Built 6 Phase 6 web routes (`/cms`, `/support`, `/portals`, `/portal/customer`, `/portal/supplier`, `/site`).
- Added and passed Phase 6 API/privacy test suite (`apps/api/test/phase6.test.mjs`, natural exit `0`, 33.9s).

## Final results

| Command | Result |
| --- | --- |
| `npm run typecheck` | Passed (0 errors, API & Web) |
| `npm run lint` | Passed (0 errors, 0 warnings) |
| `npm run build` | Passed (NestJS API + all 59 Next.js routes) |
| `node --test apps/api/test/phase6.test.mjs` | 1 passed, 0 failed (natural exit `0`, 33.9s) |
| `node --test apps/api/test/phase5.test.mjs` | 1 passed, 0 failed (natural exit `0`, 34.5s) |
| `node --test apps/api/test/phase4.test.mjs` | 1 passed, 0 failed (natural exit `0`, 36.9s) |
| `node --test apps/api/test/phase3.test.mjs` | 1 passed, 0 failed (natural exit `0`, 38.0s) |
| `node --test apps/api/test/phase2.test.mjs` | 4 passed, 0 failed (natural exit `0`, 42.2s) |
| `npx playwright test e2e/phases2-5.spec.mjs` | 2 passed, 0 failed (desktop & phone, 36 routes) |

## Baseline (before any change)

| Check | Result |
| --- | --- |
| `npm test` | 10 passed, 0 failed |
| `npm run typecheck`, `npm run lint`, `npm run build` | Passed |
| `npm audit` | 3 moderate (see below) |

No baseline test failures.

## Final results

| Command | Result |
| --- | --- |
| `npm run typecheck` | Passed |
| `npm run lint` | Passed |
| `npm run build` | Passed |
| `npm test` | 21 passed, 0 failed, 0 skipped |
| `npm run test:storage` | 3 passed, 0 failed, 0 skipped |
| `npm run test:e2e` | 12 passed, 0 failed (6 scenarios × desktop and phone) |
| `npm audit` | 0 vulnerabilities |

Skipped: Docker Compose (no Docker), real SMTP, cloud S3, browsers other than Edge.

## Upgrade of existing data

Migration `002_phase1_completion.sql` only adds; it removes no column or row.

| Check | Result |
| --- | --- |
| Clean database | Applied in every test run |
| Copy of the previous development database | 27 → 41 tables, no table lost rows, second run applied nothing. It held no orders, quotations or MFA enrolments, so a synthetic enrolment was added to the copy: encrypted, and sign-in succeeded |
| Database populated by the previous application version (synthetic quotation, two orders, PO file) | Row counts, totals and statuses unchanged; approved order received its handoff; old file downloads; an order submitted before the upgrade could be approved after it |
| The development database itself | Migrated after a backup. All earlier rows kept; one permission grant added (sales manager may delete customer contacts and addresses in own branch) |

## npm warnings

| Affected | Applicability | Action | Residual |
| --- | --- | --- | --- |
| `minimatch` through `glob`, through `@nestjs/cli` (3 moderate) | Build tool only; not in the running application | `overrides` in [package.json](../package.json) pins the CLI's `glob` to 14.0.9; no forced or major upgrade of direct dependencies; all checks rerun | None reported. Remove the override once `@nestjs/cli` depends on a fixed version |

## How to resume

1. Read this file, [requirements.md](requirements.md) and any new answers in [decisions.md](decisions.md).
2. Run `npm install`, then `npm test`.
3. Add each schema change as a new file in `apps/api/migrations`. Do not edit applied migrations.
4. Update the coverage rows as each requirement is built and tested.

## Next

1. Get the client decisions and accountant-validated tax rates, then run user acceptance of Phase 1.
2. Close the gaps in [requirements.md](requirements.md#phase-1-gaps), starting with Docker, cloud storage, SMTP, rate limiting and backups before any deployment.
3. Phase 2 only after Phase 1 is accepted.

## Conventions

- Every route is denied unless marked `@Can`, `@SelfService` or `@Public`.
- Filter lists with `scopeFilter` and single records with `findScoped` (`apps/api/src/common/access.ts`).
- Non-GET requests need the header `x-requested-with: trendzone`.
- Money and quantities are decimal strings, never floating point.
- `actionStates` in `apps/api/src/modules/approvals.ts` is the single source for what the UI offers and the API allows.
