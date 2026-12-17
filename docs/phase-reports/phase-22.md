# Phase 22 — Full-System Security, Performance and Reliability Hardening

Status: **PHASE 22 COMPLETE WITH DOCUMENTED LIMITATIONS**

Date: 2026-12-04 (Asia/Calcutta)

## Scope and boundary

This phase audited and hardened the local full system only. It did not start Phase 23, contact Hostinger, use a production database, connect to live Razorpay/courier/Google/Resend accounts, send customer communications, or run a penetration test. No production connectivity is claimed.

The audit covered the roadmap and phase reports 0–21, the dirty-worktree baseline, Prisma schema and migrations, Express middleware and routes, authentication/session/OAuth code, tenant scope and permissions, onboarding, billing, orders/imports, courier operations, tracking/webhooks, labels/storage, financial reconciliation, notifications, support, settings, automation and frontend cache/session behavior.

## Hardening changes

- Added `clearSessionCache()` and used it for account logout and unauthenticated account expiry. All React Query server state is cancelled and cleared before redirecting to sign-in, including tenant and platform data.
- Restricted platform audit reads to an explicit safe projection (`id`, tenant, action, actor role and timestamp), with bounded cursor pagination plus validated action, tenant and UTC date filters. Raw audit `detail` and actor identifiers are no longer returned by that endpoint.
- Added persisted job-envelope validation. Workers reject unsupported `payloadVersion` values and primitive/array payloads before dispatch, classify the failure as validation and place the job in a dead-letter state through the existing attempt history path.
- Added explicit bounds to support case timelines, platform membership reads and platform notification recipient reads so detail and fan-out queries cannot grow without a limit.
- Added automated coverage for session-cache clearing and malformed job payload handling.

## Audit conclusions

The existing security boundary remains fail-closed: React never connects to MariaDB; database secrets are backend-only; hosted configuration requires an allowlisted HTTPS origin, secure session settings and a configured secret; CORS and mutation Origin/CSRF checks are separate; errors and request logs are sanitized and correlated; webhook signatures, replay keys and idempotency records are persisted; provider destinations are pinned; workbook ZIP/XML and row values are bounded and formula-like output is emitted as text; encrypted label envelopes bind tenant, label and key identity.

Tenant isolation is enforced by server-selected session context, active membership and permission checks. Existing tests cover BOLA/BFLA, stale membership, self-escalation, cross-tenant resource selectors, transaction rollback, unique/FK constraints, stale job leases and ambiguous external effects. Phase 22 does not claim a formal penetration test or independent tenant-isolation certification.

Static review found no `queryRawUnsafe`, `executeRawUnsafe`, `eval`, `new Function` or `dangerouslySetInnerHTML` in application source. Raw request parsing is limited to the signed notification webhook and uses a 64 KiB, non-inflating body limit. Pagination and upload limits were reviewed across the application; support timelines and the previously unbounded platform reads were bounded in this phase.

## Database and Prisma

- Local runtime: MariaDB **11.8.9**, bound to `127.0.0.1:43306`.
- Prisma: **7.10.1**, datasource provider `mysql`, MariaDB adapter configuration preserved.
- `prisma validate` and `prisma generate` passed.
- The development database reported all 18 migrations applied and up to date. A fresh local Phase 22 browser schema applied all 18 migrations successfully.
- MariaDB integration verified foreign-key enforcement, transaction rollback and database-backed worker/job behavior. No Hostinger version or production connection was available to verify.
- No Phase 22 schema migration was required; Prisma migration diff reported `No difference detected` against the development, regression and fresh browser databases after generation.

## Verification results

| Area | Result |
| --- | --- |
| Backend typecheck | Passed |
| Backend lint | Passed |
| Backend build | Passed |
| Backend unit suite | Passed: 62/62 |
| Database integration | Passed: 1/1; MariaDB version reported as 11.8.9-MariaDB |
| Authentication integration | Passed: 11/11 |
| Tenancy/authorization integration | Passed: 8/8 |
| Onboarding integration | Passed: 6/6 |
| Billing integration | Passed: 12/12 on the isolated regression database |
| Orders/import integration | Passed: 8/8 on the isolated regression database |
| Shipment integration | Passed: 12/12 on an isolated rerun; a concurrent multi-suite run showed a transient MariaDB write conflict and was not used as acceptance evidence |
| Tracking integration | Passed: 7/7 on the isolated regression database |
| Labels integration | Passed: 6/6 on the isolated regression database |
| Readiness integration | Passed: 2/2 |
| Dashboard integration/performance | Passed: 7/7; representative fixture used 2,000 orders, 800 shipments and 2,400 tracking events; HTTP aggregation measured 435 ms and query plans used bounded indexed ranges |
| Frontend typecheck | Passed |
| Frontend lint | Passed |
| Frontend production build/prerender | Passed with a non-loopback HTTPS `VITE_API_BASE_URL`; the deliberate no-env hosted build failed closed as designed |
| Frontend unit suite | Passed: 9/9 |
| Browser/API suite | Fresh-schema run: 16 passed, 6 external courier scenarios skipped; one order-sensitive platform assertion was isolated and passed 1/1 with `--workers=1` |
| Dependency audit | Final backend and frontend `npm audit --audit-level=high`: 0 vulnerabilities after a targeted `cross-spawn` 7.1.x override; no blind dependency upgrades |

The browser suite exercised the actual Vite frontend, frontend API client, running Express backend, MariaDB and CORS/error paths. The full fresh-schema run reported 16 passes and 6 intentional external-courier skips; its platform-portal assertion was order-sensitive because parallel fixtures created jobs before the assertion. The same platform test was rerun in isolation with one worker and passed 1/1. External courier/payment browser scenarios remain skipped unless their local fixtures are explicitly enabled; this is intentional and not a production-provider claim.

## Limitations and remaining blockers

- Hostinger's actual MariaDB version, credentials, TLS requirements and network access are still unavailable. Production connectivity, Hostinger staging and deployment acceptance remain unverified.
- Audit retention duration, deletion/legal-hold policy and a controlled audit export format were not approved, so no destructive retention job or export API was introduced.
- Process-level encrypted-label restart/restore was reviewed and key binding is tested, but an actual process crash/restart rehearsal remains a local operational follow-up.
- Hosted scheduler/cron, real provider contracts, live payment verification, outbound email receipt and physical printing remain outside Phase 22.
- This report is not a penetration-test report. A qualified security review is still appropriate before production exposure.

## Files changed in Phase 22

- `frontend/src/services/session-cache.ts`
- `frontend/src/pages/auth/Account.tsx`
- `frontend/src/pages/portal/PortalShell.tsx`
- `frontend/tests/session-cache.test.ts`
- `backend/src/modules/tenancy/platform.ts`
- `backend/src/modules/billing/jobs.ts`
- `backend/src/scripts/process-billing.ts`
- `backend/src/modules/support/service.ts`
- `backend/tests/automation.test.ts`
- `frontend/package.json`
- `frontend/package-lock.json`
- `docs/MASTER-DEVELOPMENT-ROADMAP.md`
- `docs/phase-reports/phase-22.md`

