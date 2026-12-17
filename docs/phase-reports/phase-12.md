# Phase 12 — Product audit and functionality gap analysis

## Executive assessment

BrajMart Shipping has working account, team, approval, order, workbook import, label rendering and administrative foundations backed by MariaDB. Shipping and tracking orchestration persist real state in local tests. Booking, pickup, cancellation, tracking and official labels use injected courier fixtures in those tests. The application’s courier registry has no enabled adapters. Razorpay and Google have provider-facing implementations with local fixture coverage. Resend has a send transport for identity email. Authorized provider delivery and account verification remain open.

The client and platform dashboards have no metrics queries. Client Reports, admin Support and Platform settings have routes but no business implementation. The code has no general notification service, shipment/COD settlement ledger, or support case flow. Start with a database-backed tenant dashboard, then add reports and operational recovery. See the [master development roadmap](../MASTER-DEVELOPMENT-ROADMAP.md).

Phase 12 assessed local code and existing tests. Hosting, staging, DNS, certificates and production release work are deferred. The audit added two Markdown files and preserved the existing code, migrations and Git baseline `d12d1246cc005314f1efa2754cc0ec1f69a2b523`. The Phase 11 worktree was the implementation under review.

## Evidence and classification

- Inspected the Phase 0–11 reports, architecture, database design, tenancy, security, authentication, onboarding, API, courier, testing and deployment documentation. Matched the plan and historical evidence to the current source. Phase 11 describes an earlier deployment decision. This audit follows the current application-first boundary. [Prior reports](.) · [Architecture](../architecture.md) · [Database design](../database-design.md) · [API conventions](../api-documentation.md)
- Inventory covers 66 backend and 55 frontend authored application TypeScript files, the UI paths and API registrations below, the Prisma schema, all ten migrations, builds, unit tests, ten backend integration scripts, browser cases and provider fixtures. Generated client files, package source and synthetic browser output are outside the source count. [Backend entry](../../backend/src/server.ts) · [Frontend routes](../../frontend/src/ApplicationRoutes.tsx) · [Schema](../../backend/prisma/schema.prisma)
- **FULLY IMPLEMENTED AND TESTED** marks the stated local flow and its supporting tests. It can describe a subfeature, such as label encryption, with a separate classification for the external workflow. **IMPLEMENTED BUT INCOMPLETE** marks missing end-to-end behavior or a product decision. **IMPLEMENTED BUT NOT TESTED** marks executable code with no dedicated evidence for the named branch. **PARTIALLY SIMULATED** marks a verified local workflow that substitutes a provider. **MISSING** marks absent functionality. **BLOCKED BY EXTERNAL ACCESS** marks an actual integration that requires authorized documentation, credentials or a provider test account. **NOT APPLICABLE** marks a capability outside the current contract, such as charge initiation for a tracking-only courier.

## Functionality inventory

### A. Public website

| Feature | Status | Source and actual behavior |
| --- | --- | --- |
| Home, About, How it works, FAQ and sign-in/registration links | FULLY IMPLEMENTED AND TESTED | Real prerendered pages with internal navigation and Chrome coverage. |
| Features and marketing claims | IMPLEMENTED BUT INCOMPLETE | Features, FAQ and About still describe locally implemented orders, tracking and labels as planned. The copy needs to distinguish availability of the local tools from provider activation. |
| Pricing | IMPLEMENTED BUT INCOMPLETE | Static availability/contact page. Public display has no curated plan query, published-plan projection or effective-price policy. Tenant-admin pricing and assigned-plan checkout are separate. |
| Contact email link | FULLY IMPLEMENTED AND TESTED | Public route and link open a preaddressed mail draft. Inbox receipt is outside this workflow. |
| Contact form and case submission | MISSING | No form, submission endpoint or persisted enquiry. Decide the approved contact workflow with Support. |
| Privacy and Terms | IMPLEMENTED BUT INCOMPLETE | Accessible static pages. Content covers account and business data, with no current shipping recipient, waybill, workbook, label, payment and retention coverage reviewed for release. |
| Responsive navigation and local SEO | FULLY IMPLEMENTED AND TESTED | Chrome public routes and mobile keyboard navigation, prerender, titles/canonical metadata, sitemap, robots and noindex SPA. All viewport/device combinations have not been exercised. |

[Marketing content](../../frontend/src/pages/marketing/content.ts) · [Public screens](../../frontend/src/pages/marketing/PublicSite.tsx) · [Prerender](../../frontend/scripts/prerender.tsx) · [Public browser cases](../../frontend/tests/portals.spec.ts)

### B. Authentication

| Feature | Status | Source and actual behavior |
| --- | --- | --- |
| Registration and local verification token flow | FULLY IMPLEMENTED AND TESTED | Forms, throttles, verified email token consumption, user persistence, duplicate prevention and safe responses. Tests capture delivery in memory. |
| Login, logout, session lifecycle, rotation and revocation | FULLY IMPLEMENTED AND TESTED | Argon2id credentials, server-owned session state and token hashes, expiration and CSRF. Login replaces the old session. Logout/reset revoke applicable sessions. |
| Reset and verification/resend browser flow | FULLY IMPLEMENTED AND TESTED | API integration covers consuming reset and verification links, reuse/expiry and rate limits. Browser covers recovery forms, token handling and generic states. |
| Google sign-in and account linking | PARTIALLY SIMULATED | Real PKCE/OpenID authorization URL, single-use state, subject-based matching and password reauthentication for linking. Callback/exchange outcomes use a fake provider. No authorized Google account flow exercised. |
| Actual identity email delivery | BLOCKED BY EXTERNAL ACCESS | Resend HTTP transport exists. Verified sender/key and authorized receipt and failure tests are needed. |
| Multi-business switching and unauthorized/expired sessions | FULLY IMPLEMENTED AND TESTED | Server switches active tenant, socket/browser/API test evidence covers tenant selection and denied, expired and revoked access. |
| Account unlink and session-device management | MISSING | Account presents identity, verification and conditional linking. No unlink, list/revoke other devices, MFA or self-service profile edit flow. Assess the required scope before adding them. |

[Auth API](../../backend/src/modules/auth/router.ts) · [Credentials](../../backend/src/modules/auth/credentials.ts) · [Sessions](../../backend/src/modules/auth/sessions.ts) · [Auth tests](../../backend/tests/auth.integration.ts)

### C. Tenant and team management

| Feature | Status | Source and actual behavior |
| --- | --- | --- |
| Business creation, onboarding, resubmission and approval | FULLY IMPLEMENTED AND TESTED | Pending workspace, versioned submissions, reviewer decision/reasons, audit, plan/service assignments and payment-pending handoff. New businesses require verified payment for activation. |
| Business profile and archive | FULLY IMPLEMENTED AND TESTED | Profile contact fields and tenant archive with explicit confirmation on the business detail route. Archive clears active selections and revokes pending invites where applicable. |
| Membership, roles, permissions, team and owner protection | FULLY IMPLEMENTED AND TESTED | Owner/manager/operator/viewer matrix, permission ceiling, scoped roster, suspend/remove and transactional last-owner protection. Platform role grants are independent. |
| Invitation creation, reuse protection, revoke and acceptance | FULLY IMPLEMENTED AND TESTED | Single-use, expiring link bound to verified email. Manual sharing is a working UX. |
| Automatic invitation email | MISSING | Creation returns the invitation link to the authorized inviter. Team actions do not call a mail or notification service. |
| Business suspension and restoration | FULLY IMPLEMENTED AND TESTED | Dedicated tenant and platform lifecycle checks, clearing active context and audited admin actions. Distinct from a billing hold. |
| Audit logs and historical visibility | IMPLEMENTED BUT INCOMPLETE | Tenant/platform writes and platform paginated viewer exist. No general tenant audit browser, retention schedule, category/date filters or protected export. |

[Tenant router](../../backend/src/modules/tenancy/router.ts) · [Team rules](../../backend/src/modules/tenancy/team.ts) · [Platform lifecycle](../../backend/src/modules/tenancy/platform.ts) · [Onboarding tests](../../backend/tests/onboarding.integration.ts)

### D. Dashboard and analytics

| Feature | Status | Source and actual behavior |
| --- | --- | --- |
| Client overview and platform overview shells | IMPLEMENTED BUT INCOMPLETE | Client shows actual tenant, status and role from session context. Platform shows an activity placeholder and directory link. Neither screen requests an aggregate. |
| Order and shipment counts, delivered, pending, RTO and exception metrics | MISSING | No dashboard route, metrics request, Prisma aggregate or chart for either overview. Counts on targeted tracking/label monitors are separate operational diagnostics. |
| Courier performance and financial summaries | MISSING | Individual quotes, payment/checkout history and normalized events exist. No reporting query, actual carrier cost ledger or COD settlement data. Quote totals are estimates and cannot represent actual spend. |
| Date/courier filters, charts, report drill-down, analytics export | MISSING | Client Reports is a `PortalMessage`. No matching client service or backend reports read route. Merchant order CSV, import failures and labels ZIP serve different purposes. No fabricated chart data found. |

[Client overview](../../frontend/src/pages/portal/ClientPortal.tsx) · [Platform overview](../../frontend/src/pages/portal/AdminPortal.tsx) · [Metrics definitions](../architecture.md#delivery-operations-and-analytics-definitions) · [Tracking monitor queries](../../backend/src/modules/tracking/router.ts) · [Label monitor queries](../../backend/src/modules/labels/router.ts)

### E. Orders and workbook imports

| Feature | Status | Source and actual behavior |
| --- | --- | --- |
| Manual creation, editing and multi-item orders | FULLY IMPLEMENTED AND TESTED | Browser create/edit/confirm uses Express and persisted rows. Server computes totals, validates terms, keeps state transitions and optimistic revisions. |
| Duplication, cancellation, bulk state actions and order history | FULLY IMPLEMENTED AND TESTED | Idempotent command handles, explicit state/revision checks, atomic bulk changes and scoped event history. API integration provides deeper coverage than Chrome for duplication, cancellation and bulk. |
| Search, filters, stable ordering, paginated listing and bounded Excel export | FULLY IMPLEMENTED AND TESTED | Server search/date/state/payment filters and fixed cursor ordering. Scoped `.xlsx` export with spreadsheet text handling. Interactive column sorting is absent. |
| Excel template, map/preview, validation, duplicate detection, confirmation, history and failed rows | FULLY IMPLEMENTED AND TESTED | Signed-in full workflow against MariaDB. Scoped digest and merchant number protect duplicate/replay. Script processes a bounded leased workload and tracks row outcomes. |
| Customer and address validation | IMPLEMENTED BUT INCOMPLETE | Shape/length/phone/PIN, dispatch fields, COD and prepaid amounts checked. No address book, deliverability verification independent of a provider, or reliable external verification until serviceability is supported. |
| Scheduled import preview expiry and payload cleanup | FULLY IMPLEMENTED AND TESTED | Preview creation schedules its own seven-day expiry job. The worker clears pending payload and audits the outcome without user action. The integration test runs that job on an unconfirmed preview. |
| Recovery after an import or expiry job exhausts retries | IMPLEMENTED BUT INCOMPLETE | The generic queue can dead-letter import work and the admin lists failed jobs. No safe import retry/disposal action, age alert or independent recovery path for an exhausted expiry job. |

[Orders and imports routes](../../backend/src/modules/orders/router.ts) · [Import service](../../backend/src/modules/orders/imports.ts) · [Validation](../../backend/src/modules/orders/validation.ts) · [Order tests](../../backend/tests/orders.integration.ts)

### F. Shipments and G. Courier management

| Feature | Status | Source and actual behavior |
| --- | --- | --- |
| Provider catalog, assignments and capability governance | FULLY IMPLEMENTED AND TESTED | Platform-authorized configuration, tenant assignment, verification evidence fields and dated capability checks. Metadata cannot make an absent adapter runnable. |
| Credential configuration, encryption, rotation and secrecy | FULLY IMPLEMENTED AND TESTED | AES-GCM vault, active scope per tenant/provider/environment, previous key support and redacted metadata. Product credential verification still requires its contract and partner. |
| Ready-to-ship order selection and input checks | FULLY IMPLEMENTED AND TESTED | Eligible orders and package fields come from MariaDB. Revisions, permissions, lifecycle, subscription and domestic shipment inputs are checked. |
| Serviceability, rate comparison and quote expiry | PARTIALLY SIMULATED | Browser works with stored quote responses from an injected adapter. No real account price/serviceability. Quote expiry and stale eligibility are tested. |
| Shipment creation, booking, AWB, pickup and cancellation | PARTIALLY SIMULATED | Durable operations and booking-bound shipment/items with authoritative provider result checks. Browser and HTTP tests use deterministic adapters. |
| Booking reconciliation, error handling, operation and shipment history | PARTIALLY SIMULATED | Uncertain dispatch does not blindly replay. Provider lookup, timeout, duplicate AWB, incompatible credential, pickup/cancel and local state transitions tested. The merchant and admin history surfaces use actual records. |
| COD and prepaid handling | IMPLEMENTED BUT INCOMPLETE | Order/quote/booking calculation and snapshots distinguish COD/prepaid. No shipment collection, settlement, remittance or exception ledger. |
| Provider tracking, signed callbacks and official labels | PARTIALLY SIMULATED | Normalized engine and adapter boundaries are implemented. Concrete vendor request/response/authentication mappings require integration work and authorization. |
| Any of the eight courier sandbox/production capabilities | BLOCKED BY EXTERNAL ACCESS | `verifiedAdapters` starts empty and production code registers no adapters. Each capability needs a contract, version, credentials and separate acceptance evidence. |

[Adapter registry](../../backend/src/modules/shipments/providers.ts) · [Credentials](../../backend/src/modules/shipments/credentials.ts) · [Operations](../../backend/src/modules/shipments/operations.ts) · [Shipment tests](../../backend/tests/shipments.integration.ts)

### H. Tracking and I. Labels

| Feature | Status | Source and actual behavior |
| --- | --- | --- |
| Tracking ingestion, signed webhook gate and polling | PARTIALLY SIMULATED | Local durable inbox/delivery and poll work use controlled verifier and carrier adapter. Credential, size, signature and eligibility checks run on the real API. |
| Normalization, status reconciliation, timeline, duplicate and out-of-order events | FULLY IMPLEMENTED AND TESTED | Canonical events, scoped history, deterministic projections and special terminal handling verified with normalized fixtures. Vendor-specific code maps are outstanding. |
| Retry, quota, stale and dead job handling and admin monitoring | FULLY IMPLEMENTED AND TESTED | Backoff, eligibility and lease recovery, tenant timeline and scoped refresh, platform monitoring/authorized retry and reconcile. Capacity under sustained workload remains open. |
| Official courier label retrieval/generation | PARTIALLY SIMULATED | Booking-bound official flow, provenance, supported adapter checks and safe retrieval covered by fixture PDF/transport. Concrete provider delivery remains blocked. |
| Merchant branding, single and bulk generation, A4 and thermal | FULLY IMPLEMENTED AND TESTED | Application-generated labels for eligible booked shipments. PDF physical dimensions, type validation and rendered output tests, tenant UI, bounded batch and ZIP summary. Fixture/locally seeded booked shipments supply input. |
| PDF validation, download, printing and ZIP | FULLY IMPLEMENTED AND TESTED | Permission and ownership checks, escaped metadata, PDF bounds and action feedback. Browser opens printable output. Physical printer/driver output is unverified. |
| Encrypted storage, access and retention | FULLY IMPLEMENTED AND TESTED | MariaDB BLOB, tag and tenant/label integrity, access enforcement, expiry and purge on fixtures. Asset-containing restore and previous-key retirement across restart need dedicated exercise. |

[Tracking handlers](../../backend/src/modules/tracking/router.ts) · [Tracking tests](../../backend/tests/tracking.integration.ts) · [Label engine](../../backend/src/modules/labels/labels.ts) · [Label vault](../../backend/src/modules/labels/storage.ts) · [Label tests](../../backend/tests/labels.integration.ts)

### J. Billing and subscriptions

| Feature | Status | Source and actual behavior |
| --- | --- | --- |
| Plan configuration, assignment and billing eligibility | FULLY IMPLEMENTED AND TESTED | Platform configures versioned monthly/annual INR pricing, term and grace settings. Checkout uses server-owned terms for the assigned plan. |
| Checkout, payment verification and webhooks | PARTIALLY SIMULATED | Browser opens the Razorpay Checkout contract. Signed callbacks and raw-body webhooks are reconciled with provider order/payment facts. Fixture covers interruption, replay, amount/currency mismatch and failure. Authorized Test Mode remains external. |
| Subscription lifecycle, manual renewals, failure, grace, cancellation and reactivation | FULLY IMPLEMENTED AND TESTED | Internal state machine uses verified capture, period and expiry, with independent administrative holds. Manual renewals and recovery tested with provider fixtures. |
| Refund records | PARTIALLY SIMULATED | Reconciles authoritative refunded amount/state and updates the matching invoice and eligibility. Stores current cumulative amount and webhook/invoice history. No per-refund ledger or in-app refund initiation. |
| Invoice downloads and billing history | IMPLEMENTED BUT INCOMPLETE | Tenant owns persisted invoice/payment/subscription records and a scoped downloadable HTML payment record. Approved tax invoice format and merchant-facing accounting reports are open. |
| Automated recurring charges | MISSING | Renewals are separate user-initiated orders. Decide whether mandates and an automated recurring subscription are required. They are not prerequisites for the tested manual renewal workflow. |

[Billing tenant routes](../../backend/src/modules/billing/tenant-router.ts) · [Payment finalizer](../../backend/src/modules/billing/payments.ts) · [Invoice output](../../backend/src/modules/billing/records.ts) · [Billing tests](../../backend/tests/billing.integration.ts)

### K. Notifications

| Feature | Status | Source and actual behavior |
| --- | --- | --- |
| Account verification and password reset email | PARTIALLY SIMULATED | Token handling and link composition are exercised using an in-memory mailer. Real code uses Resend when configured. |
| Identity email failure handling | IMPLEMENTED BUT INCOMPLETE | Bounded transport, generic response, warning with request ID and user-initiated resend. No durable attempt history, bounce webhook, automated recovery or delivery state. |
| In-app inbox/unread, shipment status, payment, invite and admin notifications | MISSING | No domain event outbox, notification model, scheduling, UI inbox or typed channel dispatch. Manual invite sharing exists. |
| User notification preferences | MISSING | No per-event/channel preference storage or consent controls. Define mandatory security notices independently from optional delivery. |

[Identity email transport](../../backend/src/modules/auth/email-delivery.ts) · [Identity delivery path](../../backend/src/modules/auth/credentials.ts) · [Worker dispatch](../../backend/src/scripts/process-billing.ts)

### L. Super Admin and M. Client portal

| Feature | Status | Source and actual behavior |
| --- | --- | --- |
| Admin business directory, approvals, plans, provider assignments and tenant lifecycle | FULLY IMPLEMENTED AND TESTED | Role-specific screen/navigation, scoped review and actual state mutations. Secret-bearing credential input has a dedicated UI. |
| Admin payments/subscriptions, provider monitoring, tracking and labels | PARTIALLY SIMULATED | Authorization, persisted records, failure views and explicit review actions operate locally on fixture provider facts. No real account verification. |
| Admin job monitoring and recovery | IMPLEMENTED BUT INCOMPLETE | `/admin/jobs` shows billing and failed imports. Courier/tracking/label monitors are elsewhere with different permissions and actions. No common queue view for age, attempts, failure, heartbeat and recovery policy. |
| Admin audit log | IMPLEMENTED BUT INCOMPLETE | Platform record page with cursor and actor/action data available at service layer. UI shows action, business ID and date. No common investigation/filter/export, archive, or immutable audit sink. |
| Admin support and settings | MISSING | Route shells show prepared messages. No case management, safe support access workflow or setting record/allowlist API. `SUPPORT_ADMIN` currently lists limited business information. |
| Client navigation, team, onboarding, order/import, tracking and label routes, profile/settings | FULLY IMPLEMENTED AND TESTED | Shell, selected tenant and role checks, database-backed modules mapped in sections B–I. Profile exposes identity and account link. Settings manages the business contact profile. Provider-dependent operations retain separate classifications above. |
| Merchant dashboard, reports and support | MISSING | Dashboard has a tenant card and placeholder, Reports is a placeholder, and there is no `/app/support` route. |
| Client switcher pagination and support UX | IMPLEMENTED BUT INCOMPLETE | Switcher only lists fetched pages and provides no fetch-next control. `/businesses` can load additional memberships. Customer-facing support case tracking is absent. |
| Account link visibility for a populated identity without provider configuration | IMPLEMENTED BUT NOT TESTED | Conditional Account link rendering is implemented. The login form uses the capability response. No dedicated browser case verifies the unconfigured Account path, which currently renders the control for an eligible identity. |

[Portal routing](../../frontend/src/ApplicationRoutes.tsx) · [Navigation and placeholders](../../frontend/src/pages/portal/navigation.ts) · [Client portal](../../frontend/src/pages/portal/ClientPortal.tsx) · [Platform routes](../../backend/src/modules/tenancy/platform.ts)

### N. Background processing and O. Security and reliability

| Feature | Status | Source and actual behavior |
| --- | --- | --- |
| MariaDB queues, atomic claim, leases, bounded retry/backoff, idempotency and dead letters | FULLY IMPLEMENTED AND TESTED | General and tracking worker selection, compare-and-set claims, fenced commits, stale reclaim, deduped commands/jobs, deadline, heartbeat. Concurrency across real processes is exercised locally. |
| Local scheduled task commands and cleanup | IMPLEMENTED BUT INCOMPLETE | General worker processes billing, imports, couriers, webhooks and labels. Tracking worker scans due poll candidates. Label purge and scheduled import expiry work. Auth/token/audit retention, expired job recovery, scheduling under load and queue-wide operational summaries remain open. Hosted cron is deferred. |
| Failure recovery | IMPLEMENTED BUT INCOMPLETE | Billing, tracking, courier and label operators have bounded retry/reconcile paths. Import monitor surfaces dead jobs without an explicit generic replay or disposal workflow. Encrypted asset restore and large-queue recovery lack exercise. |
| CORS, session/CSRF, tenant isolation, RBAC and object/function-level checks | FULLY IMPLEMENTED AND TESTED | Express middleware plus validated selected tenant and row-scoped authorization, often checked again inside the DB transaction. Positive and denied coverage across the main modules. Cross-product regression for every route/role/tenant combination remains open. |
| Provider webhook and payment validation, safe label egress and download | FULLY IMPLEMENTED AND TESTED | Local signature/replay/amount tests, PDF integrity and private download tests, approved HTTPS label host and bounded bodies. Concrete provider acceptance remains separate. |
| XSS, injection, secret handling and resource limits | IMPLEMENTED BUT INCOMPLETE | React escaping, bound Prisma data/parameters, validated domain input, no unsigned redirect flow identified in checked paths, log filtering, bounded imports/PDF/ZIP and auth quotas. No exhaustive output boundary or concurrent resource-abuse coverage. |
| Audit integrity, key/secret rotation and incident exercises | IMPLEMENTED BUT INCOMPLETE | Actor and request linkage, transactional writes, versioned encrypted vaults. No immutable audit archive, encrypted asset restore exercise, uniform retention policies or platform high-privilege step-up flow. |

[Worker](../../backend/src/scripts/process-billing.ts) · [Claims and retries](../../backend/src/modules/billing/jobs.ts) · [Tenant scope](../../backend/src/modules/tenancy/scope.ts) · [Browser policy](../../backend/src/middleware/browser-policy.ts)

## UI route and UX review

The browser covers navigation, loading/unavailable states, basic keyboard controls and key persisted mutations. Source review followed client service calls, real actions, filters, component-state handling and guard behavior for the other routes. Dedicated interactive coverage is narrower than the route inventory.

| Route or route group | Verified behavior and remaining UX gaps |
| --- | --- |
| `/`, `/features`, `/how-it-works`, `/pricing`, `/about`, `/contact`, `/faq`, `/privacy`, `/terms` | Prerendered pages, working navigation, image, mobile menu and help links. Pricing is a placeholder and feature/legal text predates shipping and billing. Contact is `mailto:`. |
| `/status`, unknown routes | Real liveness/readiness, refresh/error and navigation paths. Client screen collapses worker/schema/DB details to available/unavailable. Unknown paths show the in-app missing-page screen. |
| `/login`, `/register`, `/verify-email`, `/forgot-password`, `/reset-password`, `/account`, `/accept-invitation` | Validated forms, retry, status and conditional links. Login hides Google when disabled. Account linking still offers the action to eligible unlinked users without checking the same capability. The portal and account recovery forms use different visual shells. |
| `/businesses`, `/businesses/:tenantId`, `/app/team`, `/app/settings`, `/app/profile`, `/app/onboarding` | Business list, archived/suspended and permission states, tenant profile/team, invite controls, confirm/accept, submission/status/history. Workspace switcher pagination is missing. Profile/settings labels can better express account versus business. |
| `/app/orders`, `/app/orders/new`, `/app/orders/:orderId`, `/app/orders/:orderId/edit`, `/app/imports`, `/app/imports/:importId` | Real create, edit, duplicate, cancel, bulk and export actions, confirm dialogs, search/date/status/payment filters, empty and error states, pagination and preview/failed-row UI. Browser gap for bulk, duplicate, cancelled orders, long lists, spreadsheet limits and public action labels. |
| `/app/shipments`, `/app/shipments/:shipmentId`, `/app/create-shipment`, `/app/create-shipment/:orderId`, `/app/shipment-activity`, `/app/shipment-activity/:operationId` | Scoped list/detail, check/rate/book, conditional pickup/cancel, reconciliation state, readonly history. Dedicated Chrome coverage focuses on booking and rate comparison. Add pickup/cancel and denied roles at small viewports. |
| `/app/tracking`, `/app/tracking/:shipmentId`, `/app/labels` | Persisted timeline, refresh, individual/bulk PDF, no-provider/failed/queued/ready states and ZIP export. Verify filter pagination across multiple pages, permission-hidden actions, print popup failure and physical output separately. |
| `/app`, `/app/reports`, `/app/billing` | Tenant overview and reports contain placeholder content. Billing uses real scoped data, terms, checkout, payment and invoice history with fixture provider coverage. Add multirole, invoice, renewal, refund and CSV/XLSX behavior tests appropriate to the shipped records. |
| `/admin`, `/admin/businesses`, `/admin/approvals`, `/admin/approvals/:tenantId`, `/admin/assignments`, `/admin/assignments/:tenantId`, `/admin/plans` | Directory, application lifecycle, plan and assignment actions work. Overview is a placeholder. Plan/provider pickers fetch a single page of up to 100 entries. Admin tables use fixed sorts and have varying feedback/keyboard patterns. |
| `/admin/couriers`, `/admin/couriers/credentials/:tenantId`, `/admin/shipments`, `/admin/tracking`, `/admin/labels` | Real protected monitors and provider metadata. Courier credential lookup asks for a raw business UUID, and credentials use generic JSON input. Browser evidence is narrower than the API coverage. |
| `/admin/subscriptions`, `/admin/subscriptions/:tenantId`, `/admin/payments`, `/admin/jobs`, `/admin/audit`, `/admin/support`, `/admin/settings` | Scoped billing and payment filters/history, holds, retry/queue and audit listings. Missing support/settings actions and clear cross-module failure drill-down. Many administrative queries use cursor paging with fixed ordering and limited filters. |

No fabricated dashboard chart or seeded production mock route was found. Fixtures are under `backend/tests` and `frontend/tests`. Report, support and settings placeholder navigation is visible to allowed roles. Existing primary routes are wired in source. Exhaustive cross-browser, keyboard and every button-state verification remains open. The frontend admin namespace is `/admin`. The `/platform` namespace is the API route group under `/api/v1`. The earlier staging runbook's frontend `/platform/...` refresh instruction needs correction when deployment documentation resumes.

## API endpoint inventory and controls

Source inventory found **130 explicit method/path combinations** under `/api/v1`, including both paths in the auth email loop. Express-generated HEAD/OPTIONS and the two fallback identity registrations when auth is absent are excluded. All methods listed are explicit. Paths below are relative to the group prefix. `/:id` is occasionally shortened in descriptions. See source for exact parameter names.

Common behavior is `data` JSON, structured `error` with request ID, strict bounded parsers and a validated or empty query on the main handlers. Intentional exceptions are file responses, accepted webhook acknowledgments, status-only responses, and OAuth redirects. The router applies exact client CORS and mutation origin checks, except signature-authenticated ingress mounted separately. Tenant routes apply session and CSRF protection, reject an alternate tenant header and validate the selected tenant. Scoped operations apply action permissions and use tenant-qualified lookups, with authorization rechecked inside transactions on the principal write paths. Platform routes have separate platform permission checks and scoped audited mutations. Lists generally use bounded pagination or fixed result limits.

| Prefix and endpoints | Handler-level checks, persistence and exception coverage |
| --- | --- |
| **Health** `/health`: GET `/live`, `/ready`, `/worker` | Public coarse signals. Empty or enumerated query, bounded readiness probe, MariaDB marker and queue heartbeat checks, sanitized `503`. |
| **Identity** `/auth`: GET `/csrf`, `/me`, `/session`, `/google`, `/google/callback`. POST `/register`, `/login`, `/logout`, `/verify-email`, `/resend-verification`, `/forgot-password`, `/reset-password`, `/google/link` | Session protected identity/logout/link, anon or session CSRF for mutations, cookies and Zod, throttles and transactions. Token/state consumption, password-reset revocation, and link reauthentication. OAuth uses redirect; absent provider returns its unavailable path. |
| **Membership and selected tenant** `/tenants`: GET `/`, `/active`. POST `/`, `/select`, `/invitations/accept` | Auth actor permission or specific membership, transactional owner creation, durable selection and single-use invite. Cursor by tenant membership and validated IDs. |
| **Tenant profile/team** `/tenants/:tenantId`: GET/PATCH/DELETE `/`. GET `/members`, `/invitations`. PATCH/DELETE `/members/:userId`. POST `/invitations`. DELETE `/invitations/:invitationId` | Active tenant and role for each action, fallback-safe business/contact fields, last-owner and inviter ceilings, archived-state checks, scoped audit and row locks. No separate request idempotency key expected for these state updates. |
| **Tenant onboarding** `/tenants/:tenantId`: GET `/onboarding`, `/onboarding/history`. POST `/onboarding` | Read/submit permissions, meaningful profile and application validation, revisions, command key, transactional status and history. Provider/plan pickers are platform-side. |
| **Tenant billing** `/tenants/:tenantId`: GET `/billing`, `/billing/payments`, `/billing/invoices`, `/billing/invoices/:invoiceId/download`, `/billing/history`. POST `/billing/checkout`, `/billing/checkout/:checkoutId/confirm`, `/billing/cancel` | Bill-read/manage permissions, checkout command and stored plan terms, amount/currency and signature validation, time boundaries, verified atomic finalizer. File is tenant-scoped HTML; external calls outside transaction. |
| **Tenant orders** `/tenants/:tenantId`: GET `/orders`, `/orders/export`, `/orders/:orderId`, `/orders/:orderId/history`. POST `/orders`, `/orders/:orderId/duplicate`. PUT `/orders/:orderId`. PATCH `/orders/bulk`, `/orders/:orderId/state` | Operation permissions and paid access, bounded date/search filters and XLSX, explicit revision/state validation and computed totals. Mutation command dedupe and locked event/history; bulk all-or-nothing. |
| **Tenant imports** `/tenants/:tenantId`: GET `/order-imports/config`, `/order-imports/template`, `/order-imports`, `/order-imports/:importId`, `/order-imports/:importId/rows`, `/order-imports/:importId/failed`. POST `/order-imports/preview`, `/order-imports/:importId/confirm` | Create/import access, bounded non-inflating XLSX ingress and archive/formula checks, scoped digests and rows, replay checks and queue persistence. Read-only detail can show derived expiry. |
| **Tenant shipment operations** `/tenants/:tenantId`: GET `/shipping/ready`, `/shipping/providers`, `/shipping/operations`, `/shipping/operations/:operationId`, `/shipments`, `/shipments/:shipmentId`. POST `/shipping/serviceability`, `/shipping/quotes`, `/shipping/bookings`, `/shipments/:shipmentId/pickups`, `/shipments/:shipmentId/cancel` | Capability/credential/environment/subscription gates, scoped quote/order and shipment state lookup, package validation, expiry and durable operation dedupe. Jobs preserve reconciliation state when the result is uncertain. |
| **Tenant tracking** `/tenants/:tenantId`: GET `/tracking`, `/tracking/:shipmentId`, `/tracking/:shipmentId/events`. POST `/tracking/:shipmentId/refresh` | Tracking read and update gates, eligible booked identity, normalized data, cursor limits, manual request quota and atomic scheduled work. |
| **Tenant labels** `/tenants/:tenantId`: GET `/labels/shipments`, `/labels`, `/labels/batches`, `/labels/batches/:batchId`, `/labels/:labelId/file`, `/labels/batches/:batchId/archive`. POST `/labels/batches`, `/labels/:labelId/retry`, `/labels/:labelId/print` | Separate read/generate/print permissions, tenant-qualified batch/label/asset, command dedupe, bounded BLOB/ZIP and expiry/integrity checks; no-store file responses. |
| **Webhooks**: POST `/webhooks/razorpay`, `/tracking-webhooks/:credentialId` | Session and browser CORS do not authenticate webhook senders. Bounded raw bodies, provider signature/credential and scope checks, replay identity, durable inbox/job transaction, and finalizer evidence. Account-specific verifier is absent for all eight couriers. |
| **Platform identity and tenant status** `/platform`: GET `/me`, `/tenants`, `/audit`. PATCH `/tenants/:tenantId/status` | Independent role, reduced directory access, scoped audited lifecycle transaction, refusal to bypass payment and guarded status transitions. |
| **Platform applications and assignments** `/platform`: GET `/applications`, `/applications/:tenantId`, `/applications/:tenantId/history`, `/applications/:tenantId/submissions`. POST `/applications/:tenantId/review`, `/applications/:tenantId/assignments`, `/applications/:tenantId/payment-pending`. PUT `/applications/:tenantId/plan`. PATCH `/applications/:tenantId/assignments/:providerId` | Distinct review/plan/provider permissions, validation and catalog constraints, command/revision checks, transaction locks and explicit payment handoff. |
| **Platform plan and courier catalog** `/platform`: GET/POST `/plans`, `/providers`. PUT `/plans/:planId`, `/providers/:providerId`. PATCH `/providers/:providerId/capabilities/:kind` | Separate platform grants, input/configuration validation, unique catalog identity, scoped updates and actor audit. Registry availability still determines runtime capability. |
| **Platform billing** `/platform`: GET/PUT `/billing/plans/:planId`. GET `/billing/subscriptions`, `/billing/subscriptions/:tenantId`, `/billing/subscriptions/:tenantId/history`, `/billing/subscriptions/:tenantId/invoices`, `/billing/payments`, `/billing/jobs`, `/billing/webhooks`. PATCH `/billing/subscriptions/:tenantId/hold`. POST `/billing/jobs/:jobId/retry` | Billing permission for prices, lifecycle and records; transactions for locks/holds and review, job whitelist and safe state checks, scoped data projection and bounded lists. |
| **Platform import recovery** `/platform`: GET `/order-imports/jobs` | Settings permission, dead/failed import summaries and bounded paging. No replay endpoint. |
| **Platform courier operations** `/platform`: GET `/courier-integrations`, `/courier-credentials/:tenantId`, `/courier-operations`. PUT/DELETE `/courier-credentials/:tenantId/:providerId`. POST `/courier-operations/:operationId/reconcile` | Courier permission, validated credential scope, encrypted writes/retirement, bound lookup history, no unsafe replay or manual success override. |
| **Platform tracking** `/platform`: GET `/tracking`, `/tracking/jobs`, `/tracking/stale`. POST `/tracking/jobs/:jobId/retry`, `/tracking/:shipmentId/reconcile` | Courier permission and strict list/query filters, bounded diagnostics, transaction and recognized job kind/reconciliation checks. |
| **Platform labels** `/platform`: GET `/labels`, `/labels/failed`. POST `/labels/:labelId/retry` | Courier permission, bounded aggregates/list, sanitized failures, transaction-backed retry policy. |

[Router composition](../../backend/src/app.ts) · [Tenant middleware](../../backend/src/modules/tenancy/router.ts) · [Platform router](../../backend/src/modules/tenancy/platform.ts) · [Safe error structure](../../backend/src/middleware/errors.ts)

## Database, data consistency and measured query gaps

- **50 Prisma models, ten reviewed migrations.** They cover foundation, identity, tenancy, onboarding, billing, orders/imports, courier shipments, tracking, labels and heartbeat. The Prisma migration metadata table is managed separately. Each stage adds schema and, for shared jobs, extends enum values. No destructive migration was added or run. Newly migrated databases matched the schema. [Migrations](../../backend/prisma/migrations) · [Prisma schema](../../backend/prisma/schema.prisma)
- Tenant/member keys, active session association and scoped composite foreign keys link orders to items/imports, shipments to orders/credentials, tracking to tenant/shipment, and labels to assets/batches. Order command, provider AWB, active lifecycle keys, payment IDs/receipts, job dedupe, tracking delivery identity and label request keys are constrained. Nullable active slots encode expiry, release or historical records. Keep the database and application null/state invariants in any follow-up migration and test direct constraints where currently tested only through API rules.
- Existing compound indexes support tenant-order list, scoped shipment booking/history, tracking event lookup, label/group access, claim schedule/lease and identity expiration. No persistent metrics projection, notification outbox, settlement or support table exists. Report index needs should follow measured query designs. Shipment indexes cover `(tenantId, bookedAt, id)`, which is suitable for a booked-date cohort and does not directly cover every status/date aggregation. Inspect representative plans and volume for proposed analytics and state-filtered access.
- **Confirmed page-level extra queries.** `importHistory` maps each queued/processing import through `importView`, which issues a job lookup for each such row. Batch label archive reads bounded items and decrypts sequentially. Tracking discovery evaluates candidate shipments and related eligibility per row. Track query counts and batch equivalent lookups where they yield measurable benefit. [Imports](../../backend/src/modules/orders/imports.ts#L161) · [Archive route](../../backend/src/modules/labels/router.ts#L185) · [Tracking discovery](../../backend/src/modules/tracking/sync.ts#L94)
- Platform audit/monitoring aggregates lack realistic-volume benchmarking. Cursor-based pagination avoids unbounded result transfer but some status/name filters rely on broad scans. Measure the query budget, returned rows and offset-free stable ordering before adding indexes. Encrypted BLOB capacity and actual connection headroom need local load and restore scenarios first.

## External integrations and access gates

Provider tests were local. Public documents confirm product descriptions or candidate contracts. The audit opened public documentation and did not issue authenticated or mutating provider requests. Keep all eight courier entries disabled until every requested capability is backed by authorized sandbox evidence for the relevant account, product and version.

| Integration | Implemented and locally exercised | Required to verify actual behavior |
| --- | --- | --- |
| Google OAuth | Real Google client library and S256 authorization URL. Exchange identity and redirects exercised with a controlled callback fixture. | Authorized OAuth client, exact redirect URI, consent settings, verified test accounts and negative callback/link checks. [Google OAuth web applications](https://developers.google.com/identity/protocols/oauth2/web-server) |
| Resend | Fixed send API adapter, identity templates, request deadline and log-only failure response. Captured local messages and test transport. | Authorized API key, verified sender and recipients, test delivery receipt. For reliable notifications, add delivery IDs, signed provider events and idempotent retry decisions. [Resend send API](https://resend.com/docs/api-reference/emails/send-email) |
| Razorpay | Test/live selection and explicit live guard, Checkout provider operations, signed callbacks/webhooks and durable evidence. Local Checkout script/HTTP fixtures simulate payment states. | Approved pricing, authorized Test Mode account, callback credentials, capture configuration and payment state/amount/refund/retry evidence. [Razorpay webhook validation](https://razorpay.com/docs/webhooks/validate-test) |
| Delhivery | Catalog record and shared adapter boundary only. | Confirm approved B2C product, warehouse, official capability/auth contracts, sandbox token and synthetic shipments for each approved feature. [Delhivery B2C API](https://one.delhivery.com/developer-portal/documents/b2c/) |
| DTDC | Catalog record and shared adapter boundary only. | Authorized enterprise onboarding, operations and label/tracking contract, test account and credentials. [DTDC enterprise](https://www.dtdc.com/b2b-enterprise/) |
| Shree Maruti | Catalog record and shared adapter boundary only. | Confirm intended InnoFulfill product and current partner specification for supported shipment, tracking and label operations. Obtain test credentials and evidence. [InnoFulfill](https://shreemaruti.com/innofulfill/) |
| Ekart | Catalog record and shared adapter boundary only. | Partner onboarding documents, supported operation contract, test account/credentials, authenticated examples and reconcile policy. [Ekart FAQ](https://www.ekartlogistics.in/faq) |
| Shadowfax Forward | Catalog record and shared adapter boundary only. | Confirm Forward product and credential method, applicable service, staged example contracts, approved label file host, authoritative lookup and callback verification. [Shadowfax developer reference](https://developer.shadowfax.in/docs/api-reference) |
| Blue Dart | Catalog record and shared adapter boundary only. | Contracted product, authorized developer access, test credentials and waybill/booking/tracking/label operation details. [Blue Dart integrations](https://api.bluedart.com/business-integrations) |
| India Post | Catalog record and shared adapter boundary only. | Approved business parcel/product contract, technical API access, test mechanism and tracking and label/cancellation operation availability. [India Post business parcel](https://www.indiapost.gov.in/mailproducts/premiumservices/businessparcel) |
| TrackCourier | Catalog record and shared adapter boundary only. Proposed tracking-only policy. | Confirm vendor/account and covered carriers, test entitlement, API key, event identity and callback authentication. Booking, pickup and official labels are **NOT APPLICABLE**. [TrackCourier API](https://api.trackcourier.io/docs) |

Official samples provide candidate request and response shapes. Implement each adapter against authorized versions, with captured synthetic fixture provenance, capability flags and explicit handling for supported, rejected, ambiguous and unavailable operations. [Courier contract workflow](../courier-integrations.md) · [Phase 9 integration history](phase-9.md)

## Security and reliability findings

The local, defensive review traced tenant and platform role boundaries, scoped object ownership, CSRF, DOM/file output, SQL bindings, provider egress and ingress, payment finalization, upload limits, credential and label encryption, audit and failure handling. No confirmed critical authorization or isolation failure was reproduced in the exercised routes. The following gaps have concrete source evidence. Hosted observations are deferred.

| Priority | Finding | Required verification or remediation |
| --- | --- | --- |
| Medium | Import preview retention depends on the dedicated expiry job running. If that job becomes `DEAD`, the read-side `EXPIRED` projection and confirm rejection do not clear the stored valid-row payload. No operator recovery action exists for import expiry. Normal unconfirmed expiry and clearing are already tested. | Alert on overdue/dead expiry jobs and test an audited, bounded recovery action that preserves active previews and imported orders. Verify cutoff behavior across suspension and concurrent worker activity. [Preview scheduling](../../backend/src/modules/orders/imports.ts#L60) · [Expiry cleanup](../../backend/src/modules/orders/imports.ts#L96) · [Existing expiry regression](../../backend/tests/orders.integration.ts#L278) |
| Medium | Auth and billing security controls exist, but privileged staff lack application MFA/step-up and sessions lack a device/revocation UI. Generic grants carry many administrative domains. | Agree high-impact role/step-up policy, use separate capabilities, test privilege downgrade and sensitive mutation reauthorization across modules. [Platform and tenant permissions](../../backend/src/modules/tenancy/permissions.ts) · [Sessions](../../backend/src/modules/auth/sessions.ts) |
| Medium | Retention and tamper-resistance are incomplete. Auth expiry is enforced at read time. No general auth throttle/token/session retention, protected audit export or immutable archive. | Add approved schedules and test safe audit redaction, review/export access, expired record cleanup limits and legal retention. [Auth records](../../backend/prisma/schema.prisma) · [Platform audit](../../backend/src/modules/tenancy/platform.ts#L75) |
| Medium | App limits are per request/job. Multiple allowed workbook exports, previews or label archives can use significant CPU and memory concurrently. Archive assembly is in memory. | Measure local synthetic concurrent traffic. Permit bounded work per tenant and necessary operations globally, use batching/streaming only where evidenced and test backpressure/failure recovery. [Workbook validation](../../backend/src/modules/orders/workbook-safety.ts) · [Label ZIP handler](../../backend/src/modules/labels/router.ts#L185) |
| Medium | No independent recovery exercise for persisted encrypted label assets, and key rotation depends on current plus previous key. Prior restore sampled a schema with zero label rows. | Restart and restore asset-bearing fixture in a separate local DB with matching test keys; compare decrypted bytes and use a second tenant to verify denial. Document old-key retirement and failure behavior. [Label vault](../../backend/src/modules/labels/storage.ts) · [Prior restore](phase-11.md#14-observability-and-backup) |
| Medium | Credentialed local CORS, CSRF and rate limiting pass representative cases. No cross-every-role and active/inactive tenant policy matrix for all endpoints, including exports and less-used admin actions. | Add table-driven boundary coverage for any authenticated route introduced, and fill representative existing gaps for foreign IDs, suspended/expired state, role changes and concurrent revocation. [Tenant scope](../../backend/src/modules/tenancy/scope.ts) · [Authorization cases](../../backend/tests/tenancy.integration.ts) |
| Medium | General and tracking heartbeats prove a run completed. They do not reveal work remaining. Tracking-only pass takes up to 20 jobs, so two intended runs provide at most 40 dispatches/day before additional controlled execution. No capacity/fairness or process-kill recovery exercise at realistic volume. | Instrument oldest age and queue depth, preserve explicit eligibility and fencing, and test a backlog larger than one run with separate providers, repeated faults, expiry and healthy-worker checks. [Worker bounds](../../backend/src/scripts/process-billing.ts) · [Tracking discovery](../../backend/src/modules/tracking/sync.ts#L94) |
| Low | Confirmed local configuration gap in Account UI. Eligible verified users can see Connect Google when provider is absent. Login already reads the capability. | Reuse the same capability signal in Account and test disabled, linked, pending, provider failure and reauthentication. [Account](../../frontend/src/pages/auth/Account.tsx) · [Login](../../frontend/src/pages/auth/Login.tsx) |

The artifact fetcher checks exact configured HTTPS hosts, pinned public addresses, TLS and body limits. No database raw-unsafe call was found in authored source. Tracking and payment webhooks use separate verification paths and idempotent processing. Sensitive details in admin support workflows, notification templates and future exports need explicit projections and evidence tests as those features are added. [Label provider egress](../../backend/src/modules/labels/provider.ts) · [Tracking ingress](../../backend/src/modules/tracking/webhooks.ts) · [Razorpay ingress](../../backend/src/modules/billing/webhooks.ts)

## Code quality and maintenance findings

| Finding | Evidence, impact and regression risk |
| --- | --- |
| Confirmed N+1 in active import history | Every queued/processing row adds one job lookup to its page. Use a bounded bulk lookup keyed by existing dedupe keys when changing the list, preserve derived `FAILED`/`EXPIRED` states and measure query count. [Import history](../../backend/src/modules/orders/imports.ts#L161) |
| Worker and model names outgrew billing | `process-billing.ts` exports the compiled entry used by both `jobs:process` and legacy `billing:process`. `BillingJob` dispatches six feature families. Preserve command/artifact compatibility. Extract only policy/query functionality that is independently exercised. [Worker](../../backend/src/scripts/process-billing.ts) · [Package scripts](../../backend/package.json) |
| Component and service concentration | Shipment operations, label workflow and label router are the largest authored backend modules. Frontend Labels and AdminApplications combine lists, forms and state transitions. Shared API validation, permission and paging helpers already work. Extract tested subviews and shared patterns when touching an affected workflow, with state and permission regressions. [Shipment operations](../../backend/src/modules/shipments/operations.ts) · [Labels workspace](../../frontend/src/pages/shipments/Labels.tsx) · [Admin application](../../frontend/src/pages/onboarding/AdminApplications.tsx) |
| Repeated list and permission-state UI | Portal list/filter/empty/error/paging patterns vary among billing, tenancy and onboarding. Existing `BillingRecords`, portal and onboarding helpers cover part of the need. Reuse them after verifying screen-specific behavior and query scopes. [Billing records](../../frontend/src/pages/billing/Records.tsx) · [Portal shell](../../frontend/src/pages/portal/PortalShell.tsx) |
| Bounded result sets can hide actionable records | Workspace switcher renders pages already fetched with no additional paging control, and assignment selectors load a single page. Add selection/search paging and edge-case tests. [Client shell](../../frontend/src/pages/portal/ClientPortal.tsx) · [Assignment selectors](../../frontend/src/pages/onboarding/AdminApplications.tsx#L141) |
| Dependency and TypeScript review | AST pass over 121 authored source files found no explicit `any` nodes or cycles in resolved internal runtime imports. Generated/other dynamic dependencies are outside that graph. `recharts` has no authored import. Backend font assets use dynamically resolved files and `@prisma/client` is referenced by generated code. JSON boundary casts still merit local checks, for example the generic credential editor. [Frontend dependencies](../../frontend/package.json) · [Font resolution](../../backend/src/modules/labels/pdf.ts#L19) · [Credential editor](../../frontend/src/pages/shipments/AdminShipments.tsx) |
| Date, operational vocabulary and documentation | Auth and portal layouts differ, order filter dates are UTC, and proposed dashboard definitions use operational dates. Establish explicit display zones and date boundaries. Correct documentation that uses `/platform` as an admin UI path or describes startup/migrations from older phases. [Order directory](../../frontend/src/pages/orders/Orders.tsx) · [App paths](../../frontend/src/ApplicationRoutes.tsx) |
| Memory and resource lifetime | Label print revokes generated object URLs after a timer. PDF/ZIP and workbook cap per-operation resources. No confirmed unbounded memory leak was identified. Object URLs, app requests and popup handles under fast tenant switches need repeat/load coverage. [Print handler](../../frontend/src/pages/shipments/Labels.tsx#L32) |

## Test coverage and gaps

| Area | Existing coverage inspected and executed | High-value uncovered scenario |
| --- | --- | --- |
| Unit and contract logic | Backend environment, CORS, cookie/CSRF, readiness, PDF safety and dimensions, encryption and URL policy. Frontend central API normalization/errors/abort. | Pure metric definitions, navigation/permission UI state and authorization after a role changes between read and write. |
| Identity and account | Login/reset/verification expiry, generic recovery, brute-force, hashed sessions, OAuth state, rotation and reauthentication against fixture. Chrome registration, logout and token-recovery screens. | Real approved provider, configured versus disabled link, prior session after simultaneous browser login/logout, and delivery retry states. |
| MariaDB, authorization and tenancy | Migrations/status/drift, transactions and foreign keys, scoped routes, memberships, protected mutations and concurrent last-owner/approver. | Table-driven route/role/tenant coverage including more exports/scopes, composite FK direct checks on labels/tracking, stale entitlement and activation states. |
| Orders, imports and concurrency | UI/database flow, idempotency and revisions, filters, bulk atomic mutations, malformed archive/preview, scheduled expiry of unconfirmed previews, bounded worker and failed export. | Dead expiry job recovery, lost connection mid-batch, long selectors/pages and browser coverage of bulk and order duplication. |
| Shipments and courier adapter contracts | Ready order/rates, eligibility, provider result shape, idempotent booking, uncertain outcomes, status and credential rotation with fake adapter. | Credential/environment mapping for every approved courier, delayed stale-lease pickup/cancel, blocked/suspended company, actual authorized account evidence. |
| Tracking and webhooks | Normalization, signature/size/replay, out-of-order/terminal resolution, quota/backoff, worker lease and role tests, Chrome timeline. | Lots of poll due items, per-provider fairness and traffic quotas, quarantined future contract revisions and real webhook signing modes. |
| Labels and private files | PDF dimensions, QR, clipped-text bounds, official/merchant separation, ownership, archive and print browser, encrypted payload, tamper/expiry, signed URL controls. | Read after a restart/asset-bearing restore, old and new key versions over a real process boundary, stress of parallel BLOB/ZIP and printer/device output. |
| Billing | Razorpay fixture, signed ingress, interrupted checkout, exact amounts, failed/grace/renewal/refund and stale lease. Chrome success and failure. | Authorized capture and callbacks, partial/multi-refund accounting policy, browser renew/cancel/hold, invoice approval and cross-tenant finance exports. |
| Jobs and recovery | Compiled general/tracking split with concurrent processes and stale heartbeat. Module-local retry/dead letters. | Process kill mid-job, sustained multi-family backlog, takeover/recovery and elapsed-time stability during Chrome/build load. |
| Browser coverage | Existing 19 Chrome cases from connectivity through PDF print, team and platform. | Comprehensive cross-viewport role matrix, all dialog/search/pagination states, accessibility/keyboard/visual checks, and missing dashboard/reports/notifications/support/settings workflows after they exist. |

## Phase 12 execution evidence

Local Windows, Node 24.11.1, npm 11.6.2 and MariaDB 11.8.9. The browser and backend regression used separate new dedicated loopback databases. Each `TEST_DATABASE_URL` was taken from the private fixture file only after checking `127.0.0.1:43306` and the exact Phase 12 schema name. All ten existing migrations were applied. No app code changes, migrations for new features, external account access or deployments were performed.

| Exact command and working directory | Observed result |
| --- | --- |
| Backend `npm.cmd run build` | Passed. Prisma Client 7.10.1 generated before TypeScript emit. |
| Backend `& .\node_modules\.bin\tsc.cmd --noEmit` and `npm.cmd run lint` | Both passed. |
| Frontend `npm.cmd run build`, with `VITE_API_BASE_URL=https://api.audit.example.test` | Passed including `tsc --noEmit`. Two pre-existing Rollup warnings about Zod comment placement. |
| Frontend `npm.cmd run lint` and `npm.cmd test` | Lint passed. Five tests passed, zero failed or skipped. |
| Backend `npm.cmd run db:migrate:deploy`, `npm.cmd run db:migrate:status` and `& .\node_modules\.bin\prisma.cmd migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code` against each new target, then `npm.cmd run db:validate` | Applied ten migrations to each schema. Both current with no drift. Prisma validation passed. |
| Backend `npm.cmd test` | 16 passed, zero failed or skipped. |
| Backend `npm.cmd run test:db` | 1 passed, real transaction rollback and foreign-key enforcement. |
| Backend `npm.cmd run test:auth`, `npm.cmd run test:tenancy`, `npm.cmd run test:onboarding` | 11, 8 and 6 passed, zero failed or skipped. |
| Backend `npm.cmd run test:billing`, `npm.cmd run test:orders`, `npm.cmd run test:shipments` | 12, 8 and 8 passed, zero failed or skipped. |
| Backend `npm.cmd run test:tracking`, `npm.cmd run test:labels` | 7 and 6 passed, zero failed or skipped. |
| Backend `npm.cmd run test:readiness` | First run alongside Chrome: one passed and the compiled hosted startup assertion failed. Each child launch has a 15-second deadline. An independent missing-secret launch exited correctly in 12.553 seconds. The unchanged suite rerun after Chrome finished passed 2 of 2, zero failed or skipped, in 36.26 seconds. The precise cause of the initial failure was not captured. |
| Frontend `npm.cmd run test:browser -- --workers=1 --timeout=90000 --trace=retain-on-failure` | 19 passed, zero failed or skipped, in 12.7 minutes. Used `PLAYWRIGHT_CHANNEL=chrome`, `BILLING_BROWSER_FIXTURE=1`, `COURIER_BROWSER_FIXTURE=1`, `TRACKING_BROWSER_FIXTURE=1` and `LABEL_BROWSER_FIXTURE=1`. |
| Both apps `npm.cmd audit --json --fetch-retries=0 --fetch-timeout=12000` | Both exited 0 and reported zero findings. |
| Repository root, local isolated render runner `& <backend>\node_modules\.bin\tsx.cmd --test <backend>\tests\labels.test.ts` with `LABEL_PDF_REVIEW=1`, followed by the existing `backend/tests/verify-label-render.py` body through `py -3.12 -` with its review directory redirected | Four additional focused tests reran successfully. Four fresh A4/thermal/Devanagari fixture PDFs independently rasterized, verified text/geometry and QR, and inspected visually. No physical printer was used. |

**Final per-suite total — 109 test results passed**, including 85 backend, five frontend unit and 19 browser. The total counts the readiness rerun once and excludes the optional duplicate label tests. The first-run startup assertion failure is retained above for regression triage.

## Completion boundary and next decision

External inspection is blocked on approved account contracts and credentials for courier, Google, Resend and Razorpay. Tax invoice and settlement definitions require product/accounting decisions. Real devices and physical label printing remain unverified. Hosted checks remain deferred by this phase.

**Recommended next phase — Phase 13, tenant operational dashboard.** The MariaDB order/shipment/tracking models can supply metric definitions and tenant-scoped results using local synthetic fixtures. The approved counting definitions become the basis for reports. See the [ordered implementation plan](../MASTER-DEVELOPMENT-ROADMAP.md#implementation-sequence-and-acceptance). Implementation awaits approval.
