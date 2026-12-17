# BrajMart Shipping master development roadmap

## Phase 16 current status — financial operations and COD reconciliation

Phase 16 is complete in local development. It adds a tenant-isolated COD settlement ledger alongside, and separate from, the existing Phase 6 subscription billing ledger. It records expected COD at confirmed booking, courier remittance evidence, verified receipts, deductions, discrepancies, immutable postings, reversals, adjustments, import previews, exception workflows, bounded statements and platform oversight. Delivery state never creates a received financial amount. See [the Phase 16 financial operations report](phase-reports/phase-16.md).

The former platform overview and unified job-operations proposal remains deferred until its own approval. Its legacy planning notes remain below for traceability and are not part of Phase 16 completion.

## Phase 17 current status — tenant notifications and communication delivery

Phase 17 is complete in local development. It adds a transactional notification outbox, tenant-scoped in-app inbox and preferences, versioned escaped templates, queued email delivery with bounded retry states, signed normalized delivery-webhook ingestion, platform communication monitoring and authorized manual retry. Existing authentication mail transport, Phase 6 billing events and prior audit/job boundaries remain intact. No real email or production provider was contacted. See [the Phase 17 communication report](phase-reports/phase-17.md).

## Phase 18 current status — advanced team and permission management

Phase 18 is complete for local development only. It keeps the existing four tenant roles and two platform roles, adds an explicit deny-by-default tenant permission registry, auditable membership history, idempotent invitation acceptance, owner and role-assignment safeguards, and platform access oversight. Merchant and platform portals now expose permission explanations, membership history, users, memberships, invitation states and bounded access history. No Phase 18 schema migration was required; the existing Prisma/MariaDB model was sufficient. Local verification used MariaDB 11.8.9 and Prisma 7.10.1. No Hostinger, production database, real email or Phase 19 work was started. See [the Phase 18 access-management report](phase-reports/phase-18.md).

## Phase 19 current status - tenant support and administrative cases

Phase 19 is complete for local development with documented limitations. It adds tenant-isolated support cases, merchant-visible threads, platform internal notes, strict lifecycle transitions with optimistic revision checks, assignment, search/filtering, bounded CSV export, safe operational context, notifications and support audit history. Merchant and platform workspaces are available at `/app/support` and `/admin/support`, with Phase 18 permissions reused for access control. Attachments, real email, Hostinger credentials, production connectivity and direct support-driven domain mutations remain intentionally out of scope. Local verification used MariaDB 11.8.9, Prisma 7.10.1 and isolated synthetic fixtures. See [the Phase 19 support report](phase-reports/phase-19.md).

Phase 19 updates the Notifications, Super Admin, Client portal and Security/reliability module baselines below: support event keys are emitted through the existing outbox; platform staff have a bounded support queue and assignment/reply controls; merchants can create, reply to and reopen isolated cases; and internal notes, references, revisions and audit history are server-enforced. Unified job presentation, public contact intake, attachments and historical schema-drift cleanup remain open items.

## Current product baseline

The two application roots remain React/Vite and Express/TypeScript with Prisma and MariaDB. The Phase 12 audit maps routes, controls, persistence and test evidence across the product. This roadmap orders the remaining application work and defines local acceptance gates. Hostinger, staging, DNS, certificates, deployment and production release are deferred. Provider hooks, prices, keys and live activity each require separate authorization. [Phase 12 product audit](phase-reports/phase-12.md)

Phases 13–15 added the tenant operational dashboard, connected the order-to-delivery workflow, and established courier contract evidence and activation gates. The reports record local verification and external prerequisites. [Tenant operational dashboard](phase-reports/phase-13.md) · [Order-to-delivery workflows](phase-reports/phase-14.md) · [Courier capability evidence](phase-reports/phase-15.md)

| Module | Implemented behavior and verification | Open functionality and target phase |
| --- | --- | --- |
| **A. Public website** | **FULLY IMPLEMENTED AND TESTED** — home, About, How it works, FAQ, contact mail link, authentication entry links, public navigation/keyboard and responsive smoke, prerender and local SEO. **IMPLEMENTED BUT INCOMPLETE** — features, pricing and privacy/terms copy. | Public pricing projection, availability language and approved legal coverage in Phase 20. Contact/enquiry form is **MISSING**. Decide scope with Phase 19 Support. |
| **B. Authentication** | **FULLY IMPLEMENTED AND TESTED** — registration, token verification and resend logic, login, logout, reset, hashed sessions, login rotation, expiry/revocation, tenant switching and denied requests. **PARTIALLY SIMULATED** — Google callback/link and outbound email. | Hide unavailable link action, add role-sensitive session management or step-up if approved in Phase 22. Actual OAuth and approved email receipt are **BLOCKED BY EXTERNAL ACCESS** in Phase 23. |
| **C. Tenancy/team** | **FULLY IMPLEMENTED AND TESTED** — onboarding and approval, profile, tenant lifecycle, membership, invite link/accept/revoke/resend, roles, permissions, owner protection, idempotent acceptance and tenant audit history. **IMPLEMENTED BUT INCOMPLETE** — paginated tenant selection in shell and explicit ownership-transfer workflow. | Tenant audit retention and broader hardening in Phase 22. Direct invitation email for unregistered addresses remains intentionally unavailable until an approved provider policy. Fix selection pagination in Phase 20. |
| **D. Dashboard/analytics** | **TESTED LOCALLY** — tenant order and shipment counts, deliveries, pending shipments, returns, exceptions, date/courier filters, charts and links to filtered records. | Platform metrics in Phase 16, approved settlement metrics remain subject to finance scope, and a deferred merchant reporting and export workspace. |
| **E. Orders/imports** | **TESTED LOCALLY** — manual and Excel intake, draft edits, validation, duplication, cancellation, bulk actions, history, duplicate detection, preview expiry and failed-row XLSX. Order detail links booking attempts and shipments. Eligible orders can return to draft for corrections. | Deferred import recovery, usability and precise address rules in Phase 20, and external serviceability in Phase 23. |
| **F. Shipments** | **TESTED LOCALLY WITH PROVIDER FIXTURES** — persisted booking, AWB uniqueness, lookup-only recovery for ambiguous outcomes, verified capability gates, pickup and cancellation restrictions, and tracking-based status and drill-down. Order snapshots retain prepaid/COD data. | Broader operation and recovery coverage in Phases 16 and 21, and real carrier operations gated in Phase 23. |
| **G. Couriers** | **TESTED LOCALLY** — eight-provider evidence registry, scoped encrypted credentials and rotation, capability gates, outcome telemetry and recovery. Simulated contract tests cover Shadowfax forward rates, tracking and booking-response parsing, TrackCourier.io polling and signed callbacks, and Delhivery and Blue Dart tracking request construction. | All eight are live-disabled. Partner documents, account-specific requirements and authorized sandbox/live evidence are tracked per capability. Future activation is gated in Phase 23. |
| **H. Tracking** | **TESTED LOCALLY** — normalized status, deduplication, delayed and out-of-order events, future-date handling, terminal reconciliation, timeline, retry/quota logic and authorized current exception monitoring. Polling and webhook tests use authenticated fixtures. | Backlog checks and operational visibility in Phase 16, shipment notifications in Phases 17–18, per-provider mappings and sandbox access in Phase 23. |
| **I. Labels** | **FULLY IMPLEMENTED AND TESTED** — single and bulk merchant labels, A4/thermal, validation, PDF download/print opening, ZIP, encryption, tenant file access and retention guards. **PARTIALLY SIMULATED** — official labels. | Encrypted asset restore and previous-key rotation in Phase 22. Physical devices and approved official PDF contract validation in Phase 23. |
| **J. Billing** | **FULLY IMPLEMENTED AND TESTED** — versioned plan config, manual lifecycle/renewal entitlement, failure/grace, hold, cancellation, reactivation and scoped records. **PARTIALLY SIMULATED** — Razorpay checkout, verification, webhooks and refund amount state. **IMPLEMENTED BUT INCOMPLETE** — internal HTML invoice/download and refund records. | Accounting format, refunds policy and finance view remain deferred. Provider account check in Phase 23. Automated renewals and in-app refund initiation are **MISSING** and require an explicit product decision. |
| **K. Notifications** | **TESTED LOCALLY** — durable tenant-scoped event outbox, in-app inbox/unread/read state, optional channel preferences with mandatory security/account categories, versioned escaped templates, queued email attempts, delivery ordering, signed normalized webhook ingestion and platform monitoring/retry. Existing auth mail transport remains preserved. | Broader event catalog and approved provider-specific delivery contract remain gated by product/provider access. Phase 18 can extend recoverable email policy; Phase 23 remains the authorized provider receipt gate. |
| **L. Super Admin** | **FULLY IMPLEMENTED AND TESTED** — approvals, plan/courier assignments, core tenant handling, access oversight, support cases, settings and the Phase 21 operations workspace. **PARTIALLY SIMULATED** — payment, subscription/provider/label/tracking monitoring backed by fixture events. | Platform overview/queue coverage Phase 16, support case tools Phase 19, approved settings Phase 20 and scoped audit/retention hardening Phase 22. |
| **M. Client portal** | **TESTED LOCALLY** — navigation, team, profile, business settings, notification bell/preferences, orders/imports, operations dashboard, and connected booking, shipment, label and tracking views. Provider-dependent actions and checkout use fixtures in tests. | Support in Phase 19, selector paging, copy and further usability in Phase 20, and deferred merchant reporting. |
| **N. Background processing** | **FULLY IMPLEMENTED AND TESTED LOCALLY** — finite worker commands, atomic claiming, leases, worker identity, attempt history, retry/backoff/dead letters, schedules, audited recovery, sanitized operations visibility, notification dispatch/email queue isolation and heartbeat. **IMPLEMENTED BUT INCOMPLETE** — retention cleanup and hosted scheduling. | Deferred import recovery, restore/load controls Phase 22 and authorized hosted scheduling. |
| **O. Security/reliability** | **TESTED LOCALLY** — tenant and role boundaries, CSRF, signed fixture provider events, payment validation, file access, tenant aggregates, capability-evidence enforcement, operation recovery and Phase 18 membership/invitation/session safeguards. | Deferred import recovery, domain/event authorization refinements in Phases 17–19, historical schema-drift cleanup, comprehensive boundary, audit, retention, key and concurrency checks in Phase 22, and provider network acceptance in Phase 23. |

## Common completion gates

- Exercise changes against fresh or upgraded, isolated MariaDB schemas with synthetic fixtures. Use additive reviewed Prisma migrations when data storage changes. Assert persistence and rollback, expected uniqueness and tenant constraints, and no drift.
- Verify each workflow from UI through API, required role and active tenant, validated input, business rules, database state and returned result. Include denied tenant/role, applicable idempotency and concurrency, failure recovery and loading/empty/error/success behavior. If a feature needs counts or money, compare results to seeded, independently checked database totals.
- Keep real provider accounts disconnected during ordinary tests. Every fixture belongs in test tooling. Validate file/notification outputs without secrets or customer data in logs, browser bundles or unscoped queries.
- Preserve existing callers, command compatibility and completed workflows. Use the applicable backend suite, build/typecheck/lint and Chrome test as acceptance evidence. Address repeatable failures and explicitly report access-dependent checks. Enter one approved phase at a time.

## Implementation sequence and acceptance

### Phase 13 — Tenant operational dashboard

**Complete in local development.** Uses Order, Shipment and TrackingSync models and existing tenant read permissions. [Phase 13 report](phase-reports/phase-13.md)

- Define date windows and the chosen display timezone, cohort versus event views, cancellation and no-event treatment, and current-state versus historical counts. Use confirmed shipment identities and deduplicated accepted tracking state. Separate pending, delivered, RTO and exceptions without double-counting or representing unknown as delivered.
- Add a paged or bounded server aggregate and a client overview with data-backed order and shipment counts, delivery/pending/RTO/exception metrics, filters, a minimal chart and meaningful loading/no-data/denied state. Retain existing tenant/status and onboarding options.
- **Acceptance** — independent SQL or an explicit row fixture gives the same counts at date boundaries and across two businesses; switching clears previous data; unsupported carrier state is labeled; negative tests guard resource and tenant access; filtered totals match their underlying orders/shipments. Add indexes only against measured query plans.

### Phase 14 — Order-to-delivery workflows

**Complete in local development.** Connects orders, booking attempts, shipments, labels, pickup, tracking, and dashboard and admin views. Provider-dependent verification uses deterministic local fixtures. [Phase 14 report](phase-reports/phase-14.md)

- Reopen eligible orders for corrections, preserve the active booking slot during uncertainty, and expose authorized lookup-only recovery.
- Apply current tracking to pickup and cancellation eligibility. Link confirmed shipments to labels and tracking, and expose current delivery attempts, exceptions and returns in the admin monitor.

### Phase 15 — Courier integration and capability completion

Official documentation, adapter implementation, contract test, sandbox evidence, live-account evidence and activation are recorded separately for each capability. The local contract tests and missing provider requirements are documented individually. [Phase 15 report](phase-reports/phase-15.md)

- Ship documented Shadowfax forward rate and tracking contracts and isolate partially implemented booking and aggregator components.
- Use the evidence gate across booking, tracking ingress, polling and labels. Preserve encrypted credential handling, lookup-only recovery and live restrictions for all eight providers.

### Phase 16 — Platform overview and job operations

Depends on Phase 13 metric conventions, Phase 15 courier evidence and existing platform permission, heartbeat and reconciliation behavior. Coordinate import failure coverage with the deferred import scope. Extend platform reads separately from tenant aggregates.

- Replace the admin overview placeholder with database-backed registrations/status, approval/plan, subscription and operational failure metrics. Give platform roles only the aggregates and drill-downs they need.
- Provide a unified read surface for billing, imports, courier, tracking and label job families, plus oldest due age, attempts, bounded counts, last pass and safe errors. Preserve each job family's existing write/reconciliation rules. Define a safe workflow for failed imports and backlog/fairness and keep ambiguous third-party mutations under review.
- Examine tracking backlog and claim/index behavior at realistic volumes. Preserve general/tracking worker commands and queue decision rules.
- **Acceptance** — role-specific platform totals agree with fixtures, heartbeat and queue health are independently visible, an over-limit backlog progresses without starvation across multiple runs, possibly dispatched requests never replay automatically, and failures reconcile safely across concurrent worker and operator actions.

### Phase 17 — Durable notifications and in-app inbox

Depends on committed approval, invitation, shipment/tracking and billing event identities. Keep payloads minimal and use the existing job/database boundaries.

- Define recipients, tenant and account scope, high-value event types, links, unread/read states, preferences by event and channel, and retention. Commit durable events with the source mutation and use dedupe keys to prevent repeated notification on replay.
- Implement a permission-aware inbox, unread counter, marking read, preferences and relevant merchant/admin event types. Cover shipment status, payment, invitations and review events where approved.
- **Acceptance** — source rollback yields zero notifications; concurrent/replayed events produce one intended notification per recipient; stale permissions suppress restricted links and data; preference and unread tests cover tenant switching, pagination and deep links.

### Phase 18 — Recoverable email delivery

Depends on notification event format and current identity mail transport. Provider account verification may run separately after authorization in Phase 23.

- Connect eligible email outcomes to finite local jobs with a send attempt record, dedupe, safe retry/backoff, permanent failure state and redacted admin visibility. Preserve short-lived authentication token secrecy. Keep account security notices distinct from optional shipment or payment email.
- Add signed delivery event mapping only from the approved provider contract, and normalize accepted, rejected, delivered and bounce outcomes. Preserve the manual invite flow when email is unavailable.
- **Acceptance** — a controlled transport verifies generated links, retries temporary failures, stops on permanent failures, ignores duplicates and rejects an unauthorized event. The database and logs never store an exposed raw reset/invite secret as unnecessary durable notification payload. No external send is required for local acceptance.

### Phase 19 — Tenant support and administrative cases

**Complete in local development with documented limitations.** Adds the support case schema, lifecycle, merchant/platform workspaces, safe read-only operational context, notifications, audit and focused integration/browser coverage. [Phase 19 report](phase-reports/phase-19.md)

Depends on tenant RBAC and optionally uses the in-app notification event flow. Document support authorization and scope before exposing tenant resources.

- Implement `/app/support` and `/admin/support` as usable case creation, thread, status and permissioned assignment/reply views. Establish visibility, access grants, case retention, audit and redacted references. Decide whether public Contact remains email or feeds an approved enquiry intake.
- **Acceptance** — two merchants create isolated cases, assigned support staff can read/respond within explicit scope, unrelated staff and tenants are denied, state transitions and actor audit persist, and private data/attachments are excluded until an approved file policy exists.

### Phase 20 — Application settings, public content and UX gaps

**Complete in local development with documented limitations.** Merchant profile, tenant preferences, branding controls, notification preferences and bounded platform settings are implemented with scoped permissions, optimistic revisions and audit events. Logo/file storage, contact-change verification, production configuration and other external/provider work remain deferred. [Phase 20 report](phase-reports/phase-20.md)

Depends on the features whose labels and permissions it presents. Work in small UI changes using current shared controls. Keep public commercial decisions and platform settings explicit and bounded.

- Replace Platform settings placeholder with approved, nonsecret versioned preferences and audit. Leave settings with no agreed owner or behavior out of the navigation. Publish only approved public pricing fields and copy. Update privacy/terms after owner review of actual shipping, label, workbook and payment handling.
- Wire workspace and admin selector paging/search, improve credential setup inputs with approved provider shape and keep backend validation, align status and recovery copy, use configured OAuth capability for account linking, align auth/portal visual language and fix any inconsistent mobile/keyboard states. Check address validation and display boundaries before changing existing order acceptance behavior.
- **Acceptance** — valid settings persist and record actor/revision, unauthorized setting changes fail, public prices do not expose private plan details, controls are wired and role-appropriate, paged selection reaches later records, and documented layouts and key workflows pass mobile/desktop and keyboard checks.

### Phase 21 — Advanced automation and background job reliability

**Complete in local development with documented limitations.** Adds durable lifecycle metadata and attempt history to the shared MariaDB job seam, atomic claims and lease recovery, bounded retry/dead-letter policies, timezone-aware tracking schedules, audited platform operations controls and a unified `/admin/jobs` workspace. [Phase 21 report](phase-reports/phase-21.md)

- Preserve each existing job family's business rules while standardizing worker identity, correlation, timestamps, retry classification, bounded execution and safe shutdown.
- Keep ambiguous courier/payment/external side effects under reconciliation rather than offering blind automatic or manual retries. Keep payloads sanitized and tenant/platform permissions explicit.
- Persist the 09:00 and 18:00 `Asia/Kolkata` tracking schedules with UTC next-run values and bounded catch-up. Do not assume Redis, a persistent worker or Hostinger cron.
- **Acceptance** — concurrent claims have one owner, stale leases cannot commit, attempts and dead letters are auditable, schedules do not duplicate, queue/search/detail views are bounded and sanitized, support visibility is read-only, and local subsystem regression remains green.

### Phase 22 — Full-system security, performance and reliability hardening

**Complete in local development with documented limitations.** The full-system audit and hardening pass is recorded in the [Phase 22 report](phase-reports/phase-22.md). No production, Hostinger, real-provider, real-payment or customer-data access was used.

- Revalidated the deny-by-default role/tenant/state authorization matrix, session rotation/expiry, CSRF and strict CORS/origin policy, input/file/provider boundary checks, secret/log redaction, webhook replay/idempotency controls, database constraints, transaction rollback and stale-lease protection.
- Cleared the complete React Query session cache on account logout and unauthenticated expiry; bounded support timelines and platform membership/recipient reads; restricted platform audit reads to an explicit safe projection with bounded cursor, action, tenant and date filters; rejected unsupported or primitive persisted job payload envelopes before handler dispatch.
- Revalidated label encryption/key binding, workbook archive and formula-safe text handling, bounded request/upload limits, finite worker execution and schedules, and measured dashboard query plans against 2,000 orders, 800 shipments and 2,400 tracking events (HTTP aggregation 435 ms in the representative local fixture).
- **Acceptance** — local MariaDB 11.8.9 schema and foreign-key/transaction tests pass; Prisma validation/generation, migration status and schema drift checks pass; backend unit/regression, frontend unit, typecheck, lint and builds pass. The fresh browser/API run recorded 16 passes and 6 intentional external-courier skips; the order-sensitive platform assertion passed in an isolated one-worker rerun. Audit retention policy, controlled audit export, encrypted-process restart rehearsal, host scheduling, real provider/payment/email access and production connectivity remain explicitly deferred until approved external access and policy decisions.

### Phase 23 — Full-system testing and product acceptance

**Complete locally with documented limitations.** The acceptance matrix, route inventory, business journeys, regression results, performance measurements, database checks and release blockers are recorded in the [Phase 23 report](phase-reports/phase-23.md). No Hostinger, production, live courier, live payment, outbound email or customer-data access was used.

- Accepted the public marketing site, authentication/onboarding, tenant/team authorization, billing fixtures, orders/imports, courier capability gates, tracking, labels, COD reconciliation, notifications, support, settings, dashboards and background operations against isolated MariaDB schemas and the real local UI/API stack.
- Final local verification recorded backend unit tests **62/62**, backend integration/regression suites all passing on a clean `_test` schema, frontend unit tests **9/9**, fixture-backed Chromium browser coverage **22/23 passed with one documented local label-popup limitation**, and **one non-fixture browser run 17/23 passed with six intentional provider skips**.
- MariaDB 11.8.9 migration status and read-only schema comparison were clean on both isolated databases; the local backup/restore rehearsal preserved synthetic records. Tracking schedules explicitly cover 09:00 and 18:00 `Asia/Kolkata`.
- **Acceptance boundary** — the product is functionally accepted for local development and deployment preparation, but production release remains blocked by Hostinger infrastructure evidence, provider contracts/credentials, real email/payment/courier receipts, persistent hosted label storage, physical-printer validation, broader browser coverage and the dependency advisories documented in the report.

### Phase 24 — Deployment and infrastructure readiness

**Complete locally with documented limitations.** The deployment audit, safe environment references, Hostinger capability matrix, backup/restore runbook and worker scheduling runbook are recorded in the [Phase 24 report](phase-reports/phase-24.md) and [deployment documents](deployment/).

- The independent frontend and backend release candidates build locally with fail-closed hosted configuration, Prisma 7.10.1 generation/validation, MariaDB 11.8.9 migration status, strict CORS/HTTPS-origin checks, graceful shutdown, encrypted database-backed label assets and finite durable workers.
- The environment reference and secret-management rules keep backend credentials out of the frontend and Git, separate development/staging/production values, and require explicit live-provider enablement.
- The compatibility matrix marks Hostinger Node/process/port/DNS/TLS/MariaDB/cron/persistent-storage/backup behavior **unverified** because no authenticated account or isolated hosted staging target was available. No production database, DNS, live provider, email, payment or customer-data access was used.
- The local browser label-print popup limitation remains classified as Chromium/Playwright `blob:` navigation behavior after a focused reproduction; PDF generation, download and print audit API paths pass. Six moderate transitive ExcelJS/archiver/glob advisories remain open because the only automated fix is a breaking ExcelJS downgrade.
- **Acceptance boundary** — Phase 24 is not a staging deployment or production release. Obtain explicit user approval and complete the operator action list before any external infrastructure change or new phase.

### Deferred authorized external integrations

Proceed one provider or named capability at a time only after authorization, official contract access and synthetic partner data. Untested features stay disabled. Hosting and production rollout remain a separate decision.

- Verify Google, Resend and Razorpay contracts only in authorized test contexts. No live payments or real customer notifications.
- Apply the evidence gate independently to Delhivery, DTDC, Shree Maruti, Ekart, Shadowfax, Blue Dart, India Post and TrackCourier. Confirm TrackCourier scope is tracking only. A catalog entry remains unavailable until code, approved credentials and scope are all present.
- **Acceptance per capability** — account and contract version documented, tolerant parsing and bounded timeouts proven with offline fixtures, authorized sandbox happy path and denial/replay/ambiguous path verified, persistence and tenant scope demonstrated, capability-specific recovery and evidence recorded, and no unsupported operation exposed to the user.

### Deferred import failure and expiry recovery

The former Phase 15 proposal remains available for separate approval. Retain the existing seven-day preview expiry behavior.

- Surface overdue and dead import tasks without exposing customer data. Provide bounded, audited recovery for exhausted work and preserve imported orders and summaries.
- Use bounded dedupe-key lookups where they improve the import history query. Verify eligibility, idempotency, concurrent recovery and preservation of active previews and imported orders.

### Deferred merchant reports and operational analytics

The previous roadmap proposed this scope for Phase 14. It remains available for separate approval and uses Phase 13 metric definitions and Phase 14 lifecycle data.

- Add a scoped Client Reports workspace with date and service filters, dispatch and delivery trends, courier performance, and stable sorting, pagination, and record links. Document the population and time window behind each metric.
- Add approved bounded XLSX/CSV exports with permission checks, formula handling and a minimal projection. Actual carrier costs and COD settlements depend on an approved finance data scope.
- Verify that UI, database, record links and export agree for an independently seeded cohort. Cover tenant boundaries, partial and late events, spreadsheet formula handling, range limits and pagination.

## Product decisions to confirm before the relevant phase

| Decision | Needed for |
| --- | --- |
| Import recovery, expiry limits and retained summary fields | Deferred import scope |
| Audit/monitoring access, support scope and data retention | Phases 16, 19 and 22 |
| Notification recipients, preferences and approved event templates | Phases 17–18 |
| Public price visibility, commercial claims and legal copy | Phase 20 |
| Invoice scope, refund ledger/granularity, manual versus automatic renewal, authoritative COD/cost sources | Deferred finance scope |
| Provider selection, official contracts, permitted test credentials and paid terms | Phase 23 |

Work on the next phase starts after approval. Completion here gives the audit and the sequence for app work. Infrastructure and release evidence stay in the prior runbook for the later release decision. [Phase 11 staging runbook](phase-reports/phase-11.md) · [Phase 12 findings](phase-reports/phase-12.md)
