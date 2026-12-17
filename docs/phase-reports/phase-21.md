# Phase 21 report — Advanced automation and background job reliability

## Verdict

**PHASE 21 COMPLETE WITH DOCUMENTED LIMITATIONS**

Phase 21 is complete for local development. The existing MariaDB-backed job families now share durable lifecycle metadata, attempt history, leases, worker identity, bounded retry classification, dead-letter outcomes and scheduled tracking sweeps. A permissioned platform operations workspace exposes sanitized job and schedule state. No Hostinger, production database, Redis, live cron, live courier, payment, email or customer-data operation was performed.

## Audit and gap analysis

The audit covered the roadmap, Phase 20 report, Phase 8–20 reports, the Prisma schema and migrations, billing/import/courier/tracking/label/financial/notification handlers, the finite worker, existing tracking schedules and the split platform admin screens.

The shared `BillingJob` table already carried most domain work, but lifecycle semantics were inconsistent: there was no durable attempt history, worker ownership, structured failure class, recurring schedule record or unified operational view. Existing retry endpoints also needed a conservative boundary around ambiguous courier mutations. The implementation below strengthens the shared seam without rewriting the completed subsystem handlers.

## Delivered scope

### Durable execution and recovery

- Added compatible lifecycle states (`CLAIMED`, `RUNNING`, `RETRY_WAIT`, `FAILED`, `DEAD_LETTER`, `CANCELLED`) while retaining legacy `QUEUED`, `DONE` and `DEAD` records.
- Added queue, correlation ID, payload version, worker ID, claim/start/finish/failure timestamps, lease metadata, attempt limits, backoff and sanitized failure class fields.
- Added `BillingJobAttempt` with monotonic attempt history, claim token, worker, duration, outcome, retryability and redacted error metadata.
- Claims remain atomic using compare-and-set updates and MariaDB-safe locking. Expired claims are recoverable; stale owners cannot finish a newer claim. Batch size and worker deadline remain bounded, and SIGTERM/SIGINT stop further claims before shutdown.
- The worker now has explicit general, tracking and communications queue selection. General jobs do not consume orphaned communication outbox work; communication jobs can be invoked explicitly.

### Retry and idempotency policy

- Retry classification covers transient, rate-limited, validation, permanent and ambiguous outcomes with bounded exponential backoff and jitter.
- Courier operations use a one-attempt ambiguous/dead-letter policy; checkout, payment webhook and other external side-effect jobs are not exposed as safe manual retries. Reconciliation remains the recovery path.
- Legacy billing retry behavior remains compatible while attempt history stays monotonic across counter resets.

### Scheduling

- Added durable `AutomationSchedule` records with timezone, cron, enabled state, next/last run, outcome/error and bounded catch-up.
- Tracking schedules are idempotently defined for 09:00 and 18:00 `Asia/Kolkata`, persisted as UTC instants (03:30 and 12:30 UTC), and enqueue `TRACKING_SWEEP` jobs without duplicate execution.
- The scheduler is locally invokable by the finite worker. No Hostinger cron or persistent worker is assumed.

### Operations workspace and security

- Added `/admin/jobs` operations workspace with queue summary, bounded filters/pagination, job/correlation search, sanitized detail, attempt history, lease/stall visibility and schedule status.
- Added audited retry, dead-letter requeue, cancellation and schedule pause/resume controls with current-state validation.
- Added `operations.jobs.read/retry/requeue/cancel` and `operations.schedules.manage`. Support administrators have read-only operations visibility; mutation permissions remain SUPER_ADMIN-only.
- Payloads are never returned by operations APIs. Secrets, credentials and customer payloads stay out of diagnostics. Ambiguous courier jobs cannot be retried from the UI.

## Database and migrations

- Added additive migrations `20261205100000_job_reliability` and `20261205110000_tracking_sweep_kind`.
- Prisma remains provider `mysql`, version 7.10.1, using the MariaDB adapter. Local MariaDB is 11.8.9 on `127.0.0.1:43306`.
- Development (`shipping_phase15_test`) and isolated regression (`shipping_phase16_full_test`) databases both report all 18 migrations applied and up to date.
- Foreign keys, transaction rollback, concurrent claims and schedule uniqueness were exercised against MariaDB. Production/Hostinger connectivity is not claimed because no production credentials were available.

## Files created or materially changed

- `backend/prisma/schema.prisma`
- `backend/prisma/migrations/20261205100000_job_reliability/migration.sql`
- `backend/prisma/migrations/20261205110000_tracking_sweep_kind/migration.sql`
- `backend/src/modules/billing/jobs.ts`
- `backend/src/modules/automation/{schedules,router}.ts`
- `backend/src/scripts/process-billing.ts`
- `backend/src/modules/tenancy/{permissions,platform}.ts`
- `backend/tests/automation.test.ts`
- `frontend/src/services/operations-api.ts`
- `frontend/src/pages/automation/OperationsWorkspace.tsx`
- `frontend/src/pages/portal/{AdminPortal,navigation}.tsx*`
- `frontend/src/styles/shipping.css`
- `frontend/tests/portals.spec.ts`
- `docs/MASTER-DEVELOPMENT-ROADMAP.md`

## Verification evidence

| Check | Result |
| --- | --- |
| Prisma validation and generation | Passed: schema valid; Prisma Client 7.10.1 generated |
| Migration status | Passed: 18/18 applied in development and regression databases |
| Prisma schema comparison | Passed: no difference detected for either isolated MariaDB database |
| Phase 21 focused automation test | Passed: 1/1 |
| Backend unit suite | Passed: 62/62 with `TEST_DATABASE_URL` |
| Backend integration regression | Passed: 104/104 across DB, auth, tenancy, onboarding, billing, orders, shipments, tracking, labels, readiness, dashboard, financial and notifications |
| Backend typecheck/lint/build | Passed |
| Frontend typecheck/lint/build | Passed; build emitted only non-fatal third-party Zod annotation warnings |
| Frontend unit tests | Passed: 8/8 |
| Browser frontend-to-Express portal workflow | Passed: 4/4, including super-admin and support-admin operations visibility and mutation controls |
| MariaDB version/constraints/transactions | Passed locally on MariaDB 11.8.9 |
| Dependency audits | Passed: 0 production vulnerabilities in backend and frontend |
| `git diff --check` | Passed; only expected line-ending normalization warnings |

## Documented limitations and follow-up

- No persistent worker service, Redis/BullMQ, hosted cron or Hostinger deployment was configured or verified. The worker remains a bounded command that must be invoked by an approved scheduler later.
- Schedule definitions currently cover the two tracking sweeps only. A broader schedule catalog and automated retention/cleanup policy require separate approval and data-retention decisions.
- Communication jobs are isolated behind an explicit communications worker mode; deployment orchestration for that mode is not part of this local phase.
- Legacy subsystem-specific admin views remain for compatibility alongside the unified operations workspace.
- Completed job payload retention is conservative; payload schema/version metadata exists, but automatic purge of historical attempts is intentionally deferred until retention policy approval.
- No live courier booking, real payments/refunds, real email, production database, Hostinger account, DNS or customer data was used.
- Phase 22 has not started.
