# Deployment checklist

Use this checklist only with an isolated environment. Phase 24 did not deploy to Hostinger or production.

## Local release candidate

- [ ] Review `git status` and the Phase 24 report; preserve unrelated Phase 0-23 work.
- [ ] Use Node 24.x matching the verified host patch. Local evidence on 2026-12-07: Node `v24.11.1`, npm `11.6.2`.
- [ ] From `backend`: `npm ci`, `npm run db:generate`, `npm run db:validate`, `npm run typecheck`, `npm run lint`, `npm run build`.
- [ ] From `frontend`: `npm ci`, `npm run typecheck`, `npm run lint`, `VITE_API_BASE_URL=https://<staging-api-origin> npm run build:staging`.
- [ ] Apply only reviewed committed migrations with a staging migration identity: `npm run db:migrate:deploy`.
- [ ] Confirm `/api/v1/health/live` and `/api/v1/health/ready`, strict CORS, cookies, CSRF, correlation IDs and sanitized errors.
- [ ] Keep source maps disabled unless a separately protected debugging policy is approved.
- [ ] Keep live payments, courier operations and outbound email disabled.

## Host/account gate

- [ ] Confirm Hostinger Node runtime, process model, assigned port, build/start commands, restart behavior, timeout, upload limit and environment-variable support in hPanel.
- [ ] Confirm both HTTPS origins, DNS ownership, TLS termination, reverse-proxy headers and SPA fallback.
- [ ] Confirm managed MariaDB version, host/port, grants, TLS mode, connection quota, character set/collation and backup access through phpMyAdmin or an authenticated staging probe.
- [ ] Create separate staging database/user and private application, migration and worker environments. Never paste credentials into chat or Git.
- [ ] Confirm persistent label storage and backup retention. The application currently stores encrypted label bytes in MariaDB; if the host changes this to filesystem/object storage, document the private path/bucket, permissions, encryption and restore plan first.
- [ ] Confirm independent worker/cron capability, UTC cadence, maximum run time, overlapping-run behavior and monitoring. Do not replace the durable queue with in-memory timers.

## Staging smoke gate

- [ ] Deploy frontend and API only to staging.
- [ ] Verify HTTPS, CORS, HTTP-only cookies, CSRF and login/logout/session rotation.
- [ ] Verify tenant isolation and RBAC with synthetic businesses/users.
- [ ] Verify migration status, persistence, rollback/restore rehearsal and readiness/liveness.
- [ ] Exercise synthetic order/import, worker queue, 09:00 and 18:00 Asia/Kolkata tracking schedules (03:30/12:30 UTC), notification queue, support case, label PDF/download and encrypted label read.
- [ ] Use provider sandboxes/fixtures only; confirm no real payment, courier or email side effect.
- [ ] Record exact URLs, runtime versions, sanitized logs, test counts and evidence in a staging report.

## Production gate (separate approval required)

- [ ] Obtain written approval after staging acceptance. Phase 24 is not that approval.
- [ ] Capture an encrypted database backup and verify key access before any migration.
- [ ] Review migration SQL, grants, DNS/TLS change, rollback artifact, monitoring and incident owner.
- [ ] Keep live Razorpay, courier and email enablement as separately approved changes.
