# Phase 19 - Tenant Support and Administrative Cases

Status: complete for local development with documented limitations. No Hostinger account, production database, real customer account, real email, live courier, live payment or Phase 20 work was used.

## Initial gap analysis

Phase 18 already supplied the server-side tenant permission registry, platform role separation, tenant membership checks, audit streams and bounded platform access workspace. Phase 17 already supplied durable notification events, tenant-scoped inbox delivery and an outbox boundary.

The remaining support gaps were:

- no durable support-case, message or case-history models;
- no explicit case lifecycle or optimistic concurrency rule;
- no merchant support workspace or platform service-desk queue;
- no distinction between merchant-visible replies and platform-only notes;
- no assignment, search/filtering, bounded export or safe operational context;
- no support-specific notification event catalog or audit coverage.

Phase 19 fills those gaps without allowing support staff to mutate orders, shipments, payments, invoices, settlements or courier state from the support surface.

## Case lifecycle and behavior

Cases move through the explicit state graph:

`OPEN -> TRIAGED -> IN_PROGRESS -> WAITING_FOR_MERCHANT / WAITING_FOR_INTERNAL_TEAM -> IN_PROGRESS -> RESOLVED -> CLOSED`.

Allowed recovery transitions are validated server-side. A resolved or closed case can be reopened to `IN_PROGRESS` with a reason and a new revision. A closed case cannot receive a reply until reopened. Replies can move `WAITING_FOR_MERCHANT` back to `IN_PROGRESS`. Every mutation accepts the current `revision`; a stale revision returns a structured 409 conflict instead of overwriting another operator's change.

Each case has a stable `SUP-...` reference, subject, description, category/subcategory, priority, severity, creator, optional assignee, related order/shipment/AWB/payment/invoice/settlement references, timestamps, resolution/closure/reopen fields and an optional idempotency key. Repeated idempotency keys return the original case for the same tenant, reject cross-tenant reuse and remain safe under a unique-key race.

## Authorization and privacy

Phase 18's deny-by-default registry now includes tenant `support.read`, `support.create`, `support.reply` and `support.reopen` permissions. These are available through the existing merchant role baseline so every tenant role can use the support workflow subject to active membership and tenant status.

Platform permissions are separate: `platform.support.read`, `platform.support.reply`, `platform.support.assign`, `platform.support.manage`, `platform.support.internal_note` and `platform.support.export`. `SUPPORT_ADMIN` receives the support permissions plus its existing read-only platform scopes. `SUPER_ADMIN` retains all platform permissions. Platform writes still use the existing role check, tenant lock and platform audit boundary.

Merchant serialization returns only that tenant's cases, merchant-visible messages and non-private timeline events. Platform serialization includes internal notes and complete case history. Internal notes are never returned by merchant endpoints, and cross-tenant case IDs, related references, assignees and list filters are rejected or return a tenant-safe not-found response.

No attachments were introduced. This is intentional until an approved file policy covers storage, malware scanning, retention, download authorization and tenant isolation.

## Persistence and migration

The additive Prisma/MariaDB schema adds:

- `SupportCase` (`support_cases`)
- `SupportCaseMessage` (`support_case_messages`)
- `SupportCaseEvent` (`support_case_events`)
- lifecycle, priority, severity and message-visibility enums

Migrations:

- `20261126100000_support_cases`
- `20261126120000_support_case_indexes`

Both migrations were applied to the isolated `shipping_phase15_test` and `shipping_phase16_full_test` databases. `prisma migrate status` reports all 15 migrations up to date on both databases. MariaDB foreign keys, rollback behavior and transaction behavior remain covered by the database integration test.

The schema-to-database diff still reports historical differences from earlier migrations (MariaDB JSON/text representation and older indexes). The Phase 19 support tables no longer have an unrecorded index difference; the remaining `support_case_events.detail` JSON representation difference follows the same existing MariaDB baseline behavior. This is documented drift, not a production zero-drift claim.

## API and workspace surfaces

Tenant routes are mounted below the selected business:

- `GET/POST /tenants/:tenantId/support`
- `GET /tenants/:tenantId/support/:caseId`
- `GET /tenants/:tenantId/support/:caseId/context`
- `POST /tenants/:tenantId/support/:caseId/replies`
- `POST /tenants/:tenantId/support/:caseId/reopen`

Platform routes are mounted below `/platform/support` for queue/detail/context, CSV export, merchant-visible replies, internal notes, assignment, lifecycle management and reopen.

`/app/support` provides case creation, filters, thread replies and reopen. `/admin/support` provides queue search/filtering, bounded export, assignment, status/priority/severity controls, merchant-visible replies, internal notes, resolution/closure fields and case timeline. The platform UI does not expose a support action that directly changes a domain record.

Operational context is a safe read-only projection: tenant-checked IDs/references and current order, shipment/tracking, payment/invoice and settlement states. It does not expose payment amounts, courier credentials, secrets or mutation controls.

## Notifications and audit

Support creation, merchant replies, platform merchant-visible replies, assignment/lifecycle changes and reopen actions use Phase 17's durable notification boundary where a recipient exists. Event keys are deterministic for replay-sensitive actions, and test teardown removes support event jobs from local fixtures.

`SupportCaseEvent` records actor, request correlation, action, status transition, detail and timestamp. Platform and tenant authorization remain independent of the browser and notification payloads contain references rather than secrets.

## Files added or changed for Phase 19

Backend:

- `backend/prisma/schema.prisma`
- `backend/prisma/migrations/20261126100000_support_cases/migration.sql`
- `backend/prisma/migrations/20261126120000_support_case_indexes/migration.sql`
- `backend/src/modules/support/service.ts`
- `backend/src/modules/support/router.ts`
- `backend/src/modules/tenancy/permissions.ts`
- `backend/src/modules/tenancy/router.ts`
- `backend/src/modules/tenancy/platform.ts`
- `backend/tests/support.test.ts`
- `backend/tests/tenancy.integration.ts`
- `backend/tests/tenant-browser-fixture.ts`

Frontend:

- `frontend/src/services/support-api.ts`
- `frontend/src/pages/support/SupportWorkspace.tsx`
- `frontend/src/pages/support/AdminSupport.tsx`
- `frontend/src/ApplicationRoutes.tsx`
- `frontend/src/pages/portal/ClientPortal.tsx`
- `frontend/src/pages/portal/AdminPortal.tsx`
- `frontend/src/pages/portal/navigation.ts`
- `frontend/src/styles/shipping.css`
- `frontend/tests/portals.spec.ts`

Documentation:

- `docs/phase-reports/phase-19.md`
- `docs/MASTER-DEVELOPMENT-ROADMAP.md`

## Verification evidence

Environment:

- MariaDB: `11.8.9-MariaDB`, local loopback service on port 43306.
- Prisma Client: 7.10.1 with `@prisma/adapter-mariadb` and datasource provider `mysql`.
- Hostinger database version, credentials and production connectivity: unavailable and not attempted.

Build, static and dependency checks:

- Backend production build: passed.
- Frontend production build: passed with a temporary non-secret `VITE_API_BASE_URL=https://api.phase19.example`; no environment file was changed. Vite emitted only the existing Zod Rollup annotation warnings.
- Backend and frontend TypeScript checks: passed.
- Backend and frontend lint: passed.
- Prisma generation: passed.
- Backend and frontend production dependency audits: 0 vulnerabilities each.
- `git diff --check`: passed; Git emitted only existing line-ending normalization warnings.

Database and migration checks:

- `prisma migrate status`: 15/15 migrations up to date on both isolated local databases.
- Database integration: 1/1 passed, including MariaDB 11.8.9 connectivity, transaction rollback and real foreign-key enforcement.
- Support migration deployment: passed on both databases.
- Schema diff: historical drift remains as documented above; no production zero-drift claim is made.

Automated tests:

- Backend unit glob: 60/60 passed, including the Phase 19 support integration test.
- Focused support integration: 1/1 passed, covering idempotency, cross-tenant denial, platform queue, internal-note confidentiality, replies, lifecycle/reopen, stale revision conflict, audit and CSV export.
- Backend regression suites: 104/104 passed across database (1), auth (11), tenancy (8), onboarding (6), billing (12), orders (8), shipments (12), tracking (7), labels (6), readiness (2), dashboard (7), financial (16) and notifications (8).
- Frontend unit/component suite: 8/8 passed.
- Focused Chromium portal suite: 4/4 passed. It exercised merchant support creation/reply and platform support queue rendering against the running Express/MariaDB stack, alongside the existing portal authorization checks.

## Remaining limitations and blockers

- Hostinger MariaDB version, credentials, network access, staging, DNS, certificates and HTTPS deployment remain unverified by design. Production database connectivity must not be claimed until actual Hostinger access is supplied and tested.
- No real customer data, real email, courier, payment or notification provider was contacted.
- Attachments are intentionally omitted pending an approved secure file policy.
- Support context is read-only and deliberately does not perform order, shipment, billing, settlement or courier mutations.
- Historical Prisma/MariaDB schema drift remains and needs a separately approved baseline cleanup before claiming a zero-drift production schema.
- Pagination/export are bounded local operational tools; retention, unified job operations and broader audit/retention hardening remain roadmap work.

## Verdict

**PHASE 19 COMPLETE WITH DOCUMENTED LIMITATIONS**

