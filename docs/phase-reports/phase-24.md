# Phase 24 - Deployment and infrastructure readiness

Date: 2026-12-07  
Project: `F:\Shipping Saas`  
Final verdict: **PHASE 24 COMPLETE WITH DOCUMENTED LIMITATIONS**

## Executive conclusion

Local deployment preparation is complete. The independent React/Vite frontend and Express/Prisma backend build with hosted fail-closed configuration, the MariaDB 11.8.9 local compatibility baseline is current, the durable worker and timezone schedules are documented, and the required environment, secret, compatibility and recovery runbooks are present.

Hostinger compatibility, DNS, TLS, managed-database access, persistent hosted label storage, worker/cron execution and staging deployment remain unverified because no authenticated Hostinger session or isolated hosted staging credentials were available. No production database, DNS record, live courier, live payment, real email, customer data or production service was touched. Production deployment is not authorized by this phase.

## Scope and safety boundary

- Reviewed the master roadmap, Phase 11 deployment report, Phase 23 acceptance report, deployment/security/database/worker documentation, package manifests/lockfiles, environment examples, Prisma schema and migrations, current Git state and runtime paths.
- Preserved the existing dirty worktree from Phases 0-23. Phase 24 added documentation and the roadmap entry only; no historical migration, environment file, local asset or user data was overwritten or deleted.
- Used isolated local MariaDB schemas and synthetic fixtures. The existing local server was started for verification and was stopped cleanly after the checks.
- A source scan found only placeholders/synthetic URLs in credential-like patterns; `frontend/dist` contained zero matches for backend secret names or `mysql://`. No secret value is in this report.

## Workstream results

### A. Deployment architecture audit

The applications are independently deployable in principle: `frontend` builds to static `dist`/`dist-staging`, while `backend` compiles to `dist/server.js` and has a separate finite worker entrypoint. Vite uses a development proxy; hosted builds require a public HTTPS API origin. The API binds the assigned `PORT`, has bounded request/socket timeouts, emits correlation IDs and supports graceful SIGTERM shutdown.

The account-specific Hostinger process model, Node patch, port assignment, reverse-proxy headers, DNS/TLS, upload/timeouts, persistent filesystem, cron, process restart and subdomain support were not available to inspect. The complete requirement/evidence/status matrix is in [HOSTINGER-COMPATIBILITY.md](../deployment/HOSTINGER-COMPATIBILITY.md). Older planning links are not treated as account verification.

### B. Backend readiness

- `npm run build` generates Prisma Client 7.10.1 and compiles `dist/server.js`.
- `npm start` is `node dist/server.js`; worker is `node dist/scripts/process-billing.js` with explicit queue selection.
- `parseEnv` rejects missing hosted database/origins, non-HTTPS hosted origins, loopback hosted origins, malformed MySQL URLs and invalid limits. `parseAuthEnv` rejects missing/invalid hosted `AUTH_SECRET`, mismatched OAuth/mail sets and unapproved frontend origins.
- `PrismaMariaDb` uses bounded connect/acquire/socket timeouts, UTC timezone and optional strict CA verification. The server uses Helmet, strict CORS/origin/CSRF checks, no-store responses, 64 KiB JSON limits, request correlation and sanitized error logging.
- Graceful shutdown closes the HTTP listener, disconnects Prisma and has an 8-second deadline. The worker has a bounded 45-second dispatch window, 20-job cap, lease recovery, retry/dead-letter handling and private environment-only execution.

### C. Frontend readiness

- `npm run build` passes with the public `VITE_API_BASE_URL=https://api.shipping.brajmart.com` value. A build without that value fails closed with `Hosted builds require a non-loopback HTTPS origin`.
- `vite.config.ts` uses `envPrefix: []`, does not emit source maps and defines only `VITE_API_BASE_URL`. Backend credentials never enter the frontend build.
- `frontend/public/.htaccess` and the generated `spa.html` support static/public pages plus protected-route fallback where the host supports equivalent rewrites. Direct fallback verification is a staging task.
- API calls use credentialed requests through the centralized client; production cookie/CORS/TLS behavior still needs an HTTPS staging origin.

### D. MariaDB and Prisma readiness

Local read-only probe on 2026-12-07 returned:

```text
11.8.9-MariaDB    foreign_key_checks=1    character_set_server=utf8mb4    collation=utf8mb4_uca1400_ai_ci
```

The local database integration test passed transactions, rollback and real foreign keys (1/1; MariaDB 11.8.9). Prisma generation and validation passed, 18 migrations were current on the isolated database, and the read-only `prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code` returned `No difference detected` on the fresh Phase 24 schema. This is local evidence only and does not verify Hostinger's version, grants, TLS or connection quota.

#### Hostinger staging TLS verification and correction

On 2026-12-07, a credential-free probe to `srv664.hstgr.io:3306` succeeded at TCP and completed the MySQL SSLRequest/STARTTLS upgrade. No username, password, authentication response or SQL was sent. The negotiated session used TLS 1.3 and `TLS_AES_256_GCM_SHA384`.

The leaf certificate was `CN=*.hstgr.io`, with SANs `*.hstgr.io` and `hstgr.io`, issued by Let's Encrypt `YE1`. Its validity was `2026-10-12 08:16:32 GMT` through `2027-01-10 08:16:31 GMT`. Node.js completed the handshake with `rejectUnauthorized: true`, no custom CA, authorization success and successful hostname verification for `srv664.hstgr.io`, demonstrating validation through the default trusted CA store.

The strict-TLS correction now requires `sslaccept=strict` for every non-loopback `DATABASE_URL`. `sslcert` is optional; without it the MariaDB adapter receives `{ rejectUnauthorized: true }`, and with it the configured CA bytes are passed as `ssl.ca` while verification remains enabled. Unsupported TLS parameters and invalid modes are rejected, and loopback development URLs retain their no-TLS default.

The focused TLS suite passed 7/7 tests, including actual `PrismaMariaDb` constructor configuration checks for both default CA and explicit CA modes. This is certificate-only evidence. Hostinger database authentication, grants, schema state, connection quota and the actual MariaDB server version remain unverified and require a separately authorized authenticated read-only staging test.

### E. Environment and secrets

Created [ENVIRONMENT-REFERENCE.md](../deployment/ENVIRONMENT-REFERENCE.md), [SECRET-MANAGEMENT.md](../deployment/SECRET-MANAGEMENT.md) and [DEPLOYMENT-CHECKLIST.md](../deployment/DEPLOYMENT-CHECKLIST.md). They enumerate API, worker, frontend and test-only variables, identify secrets, document validation and require separate development/staging/production configuration. `.gitignore` ignores `.env*` (except examples), keys, dumps, uploads, backups and build/test output.

### F. Label storage and backup

The current implementation stores encrypted label bytes in `shipping_label_assets.ciphertext` (`MEDIUMBLOB`) with a `key_id`; AES-256-GCM AAD binds tenant and label IDs. Keys remain outside the database. This avoids assuming a restart-persistent web filesystem, but hosted DB backup/restore and key escrow are not verified. [BACKUP-RESTORE.md](../deployment/BACKUP-RESTORE.md) documents the architecture, retention, restore sequence and key-assisted decrypt check. Phase 23's local logical restore rehearsal passed with synthetic data (21 users, 1 order, 0 jobs); hosted encrypted-asset recovery remains a blocker.

### G. Workers and schedules

Created [WORKER-SCHEDULING.md](../deployment/WORKER-SCHEDULING.md). General, tracking and communications queues remain separate. The durable tracking schedules are 09:00 and 18:00 Asia/Kolkata, corresponding to 03:30 and 12:30 UTC. Local automation/readiness tests cover schedule dedupe, leases, retry/dead-letter behavior and graceful finite invocation. Hostinger long-running worker, cron frequency, overlap, timeout, restart and monitoring behavior remains unverified.

### H. Dependency security

Backend audit: **6 moderate**, 0 low/high/critical. The chain is `exceljs@4.4.0 -> archiver -> archiver-utils/zip-stream -> glob` plus `rimraf` and reports `GHSA-c6wh-w8c3-cv3g` for `glob <=14.0.5` (absolute ignore pattern with brace paths). `archiver`/`zip-stream` are transitive; the application directly uses ExcelJS for bounded workbook import/export and uses `fflate` for its own archive path. `npm audit fix --force` proposes the breaking `exceljs@0.3.0` change, so it was not applied without compatibility evidence. Upload size/row limits, formula-safe text handling, bounded filenames and no arbitrary extraction reduce risk, but do not close the advisory.

Frontend audit: **0 vulnerabilities**. No dependency lockfile change was required in Phase 24. Reassess the ExcelJS/archive chain before production and test any replacement or upgrade against import/export fixtures.

### I. Chromium label-print limitation

The focused Chromium test reproduced the existing failure at `print.waitForURL(/^blob:/)` with `net::ERR_ABORTED; maybe frame was detached?` after the application had successfully generated/downloaded a `%PDF-` file and completed the print audit request. The implementation creates a blob URL, navigates an already-open popup and revokes it after five minutes. No genuine API, PDF or storage defect was found; the issue is classified as a Playwright/Chromium blob-navigation observation limitation. The assertion was not weakened. Physical printer output remains unverified.

## Verification evidence

| Area | Command/evidence | Result |
| --- | --- | --- |
| Runtime | `node --version`, `npm --version` | Node `v24.11.1`, npm `11.6.2` |
| Prisma | `npm run db:generate`; `npm run db:validate` | Passed; Prisma Client 7.10.1 generated and schema valid |
| Migration | `npm run db:migrate:status` on isolated test DB | Passed; 18 migrations current |
| Schema drift | `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code` | Passed; `No difference detected` |
| Backend | `npm run typecheck`; `npm run lint`; `npm run build` | Passed |
| Frontend | `npm run typecheck`; `npm run lint`; `VITE_API_BASE_URL=https://api.shipping.brajmart.com npm run build` | Passed; existing nonfatal Zod Rollup comment warnings only |
| Backend unit | `npm test` | **62/62 passed** |
| Backend integration | `test:db`, `test:auth`, `test:tenancy`, `test:onboarding`, `test:billing`, `test:orders`, `test:shipments`, `test:tracking`, `test:labels`, `test:readiness`, `test:dashboard` | **80/80 passed** on isolated local MariaDB |
| Frontend unit | `npm test` | **9/9 passed** |
| Browser baseline | `npx playwright test` on reused regression DB | 16 passed, 6 intentional provider skips, 1 stale-job assertion failed; fresh isolated rerun of that platform test passed |
| Browser fresh rerun | `npx playwright test tests/portals.spec.ts --grep "platform portal"` on fresh migrated Phase 24 schema | **1/1 passed** |
| Label popup | Focused fixture test with `LABEL_BROWSER_FIXTURE=1` | PDF/download/print API passed; popup `blob:` wait reproduced `ERR_ABORTED` |
| Dependency audit | `npm audit --omit=dev` (backend), `npm audit --omit=dev` (frontend) | Backend 6 moderate transitive; frontend 0 |
| Database | `tests/database.integration.ts` and MariaDB probe | **1/1 passed**; transactions/FKs/version verified locally |
| Secret scan | Source placeholders/synthetic URLs and `frontend/dist` private-name scan | No real credential found; frontend private-name matches 0 |
| Whitespace | `git diff --check` | Passed; Git emitted only existing LF/CRLF normalization warnings |

The Playwright connectivity tests exercise the real frontend API client against live local Express/Vite/preview servers. Authentication, proxy/API origin selection, credentialed CORS, sanitized unavailable-database responses, invalid-origin rejection and anonymous protected-route denial passed in the baseline run. The fresh platform portal run also passed against the newly migrated isolated schema.

## Explicit completion answers

| Question | Answer |
| --- | --- |
| 1. Local deployment preparation complete? | **Yes.** Builds, startup guards, environment/secret references, compatibility matrix, worker and recovery runbooks are complete. |
| 2. Hostinger compatibility verified? | **No.** Account/runtime/process/DNS/TLS/database/cron/storage evidence is unavailable. |
| 3. Staging database verified? | **No.** Only isolated local MariaDB schemas were used. |
| 4. Staging deployment completed? | **No.** No authenticated host, domain or TLS target was available. |
| 5. Persistent label storage verified? | **Locally yes; hosted no.** Encrypted DB-backed assets and synthetic restore pass locally; host backup/key recovery is unverified. |
| 6. Worker and cron scheduling verified? | **Locally yes; hosted no.** Queue/lease/schedule logic passes; host execution limits and cron are unverified. |
| 7. Dependency advisories resolved? | **No.** Six moderate transitive ExcelJS/archive/glob advisories remain; the automated fix is a breaking downgrade. |
| 8. Label print-popup issue resolved or classified? | **Classified.** Focused evidence supports a Chromium/Playwright `blob:` navigation limitation; no assertion was weakened. |
| 9. Backup and restore verified? | **Locally yes; hosted no.** Synthetic MariaDB restore passed; hosted encrypted-label restore/key escrow is unverified. |
| 10. Production deployment authorized? | **No.** Phase 24 explicitly authorizes no production release. |

## Operator action list and blockers

1. Obtain an authenticated Hostinger staging target and record Node patch, app roots, assigned port, process/restart model, timeouts, upload limits, proxy headers, cron limits and persistent storage behavior.
2. Create separate staging database/user and private application/migration/worker environments. Capture `SELECT VERSION()`, grants, TLS policy, connection quota, charset/collation and `prisma migrate status` without exposing credentials.
3. Configure staging HTTPS frontend/API origins, DNS/TLS, SPA fallback, cookies, CORS and CSRF; run the staging smoke list in [DEPLOYMENT-CHECKLIST.md](../deployment/DEPLOYMENT-CHECKLIST.md).
4. Verify encrypted label backup/restore with matching private key versions and test a process restart or host restore.
5. Verify three worker queues, tracking at 03:30/12:30 UTC, overlap prevention, restart/lease recovery, logs and monitoring.
6. Reassess or replace the ExcelJS archive dependency with import/export regression evidence; independently validate physical printing and broader browser coverage.
7. Request separate written approval before any production DNS, migration, live payment, courier, email or customer-data action.

## Files created or modified

- Created `docs/deployment/ENVIRONMENT-REFERENCE.md`, `SECRET-MANAGEMENT.md`, `DEPLOYMENT-CHECKLIST.md`, `HOSTINGER-COMPATIBILITY.md`, `BACKUP-RESTORE.md` and `WORKER-SCHEDULING.md`.
- Created this report: `docs/phase-reports/phase-24.md`.
- Updated `docs/MASTER-DEVELOPMENT-ROADMAP.md` with the Phase 24 status and acceptance boundary.
- No application source, migration or environment secret was changed for Phase 24.

## Final verdict

**PHASE 24 COMPLETE WITH DOCUMENTED LIMITATIONS**

Local preparation and evidence collection are complete. The next action is user-authorized Hostinger staging verification followed by a separately approved release decision.
