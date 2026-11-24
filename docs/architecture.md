# BrajMart Shipping SaaS architecture

Phase 0 design for approval · 18 November 2026

This is a greenfield application in `F:\Shipping Saas`. The two deployable application roots will be `frontend/` and `backend/`, each with its own npm manifest, lockfile, TypeScript configuration and build. Root scripts may coordinate local checks. The operating model comes from the master brief and the existing Delivery Operations reference. The public URL redirected to the overview and returned HTTP 200. Visual inspection remains pending because the browser bridge was unavailable and native app access timed out. The dashboard concepts below follow the supplied brief. [BrajMart Delivery Operations](https://labels.brajmart.com/)

```mermaid
flowchart LR
  B["Browser"] --> W["React SPA · public, client, admin"]
  W -->|"HTTPS REST /api/v1"| A["Express API · authentication and policy"]
  A --> S["Domain services · Prisma"]
  S --> D[("Single MySQL data store per environment")]
  C["Hostinger Cron"] --> J["Finite job scripts"]
  J --> S
  S --> P["Courier, Razorpay and email adapters"]
  P -->|"Verified webhook delivery"| A
```

## Stack and experience

| Area | Design |
| --- | --- |
| Frontend | React 19, TypeScript and Vite. React Router for routes, TanStack Query for server state, React Hook Form and Zod for forms, Tailwind CSS and shadcn/ui over Radix primitives, Lucide for icons, Recharts for charts, and a typed Fetch client. |
| Backend | Node.js 24, Express and TypeScript. Route and schema validation with Zod, domain services for business rules, Prisma ORM 7 for data access, Pino structured logs and Argon2id for password hashes. |
| Persistence | Prisma `mysql` datasource with InnoDB, one authoritative store per environment. Hostinger-managed MariaDB is the approved production engine. Use a separate MariaDB instance or database for local development where practical. |
| Public website | Homepage, features, how it works, pricing, about, contact, FAQ, login, registration, privacy and terms. Prerender indexable marketing routes during the frontend build, with per-page metadata, canonical URLs and sitemap. Load current plan availability from the API. Exclude authenticated routes from indexing. |
| Client portal | Tenant switcher and operating dashboard, with orders, Excel imports and history, booking and quotes, tracking, today's deliveries, delays, RTO, labels and print history, sender profiles, reporting, billing, team, business settings, notifications and support. |
| Super Admin portal | Separate navigation and server authorization for client review, verification, pricing, subscriptions, assigned services, courier credentials, booking and shipment monitoring, payments, invoices, analytics, jobs, webhooks, announcements, support, audit and platform settings. |

Use enterprise logistics information density, with a date and courier filter bar, delivery KPIs with definitions, a drill-down status matrix, and sortable tables. On narrow screens, keep primary actions in reach and support horizontal scrolling for dense tables. Use shared design tokens and keyboard-accessible dialogs, focus management, loading, empty, error, success and confirmation states. Link only to available actions. Give the public, merchant and admin experiences their own layouts.

## Registration and billing

- The complete business registration creates a user or uses an existing authenticated user, then creates the tenant, owner membership and business profile. Capture contact, legal and address fields, GSTIN when applicable, monthly volume, requested plan and preferred services. Phase 2 builds the identity entry point, Phase 3 adds tenant ownership, and Phase 5 completes the business submission and review. Keep a transition record for `REGISTERED → EMAIL_VERIFICATION → PENDING_APPROVAL → ADMIN_APPROVED → PLAN_ASSIGNED → SERVICES_ASSIGNED → PAYMENT_PENDING → ACTIVE`. Email verification and OAuth prove identity according to their own rules. Platform approval, plan assignment, service assignment and payment are separate gates.
- Tenant onboarding, administrative suspension and subscription entitlement have separate state and histories. Rejection can return to review through resubmission. Reactivation requires restored administration standing, valid assignments and a valid entitlement. Expiry or cancellation keeps existing records available to authorized users under an explicit read and billing policy. Paid writes require server-checked entitlement. Cancellation scheduling, expiry reminders and grace period length are configuration. Existing completed shipments remain available for tracking history and eligible reconciliation.
- Use versioned price and entitlement terms. Proposed monthly plan defaults for business approval are BASIC ₹599 with 2 services, GROWTH ₹699 with 3 and BUSINESS ₹899 with a configurable 4 or 5. A plan change takes effect under its explicit billing-period policy. Lock the subscription or tenant row when enforcing assignment or shipment limits. Define billing period boundaries and shipment-limit counting before enabling limits.
- Razorpay calls occur outside database transactions. Persist an internal payment intent with tenant, billing period, plan price, currency and server-owned reference before checkout. Verify signed checkout details against the stored provider order, confirm capture and matching amount/currency on the backend, or accept a validated webhook carrying the equivalent verified facts. The callback and webhook share a transactional finalizer, unique payment identity, idempotent entitlement update and invoice issuance. Store refunds and failures as events, protect against out-of-order deliveries, and reconcile uncertain outcomes before initiating a second charge. Phase 6 will validate account eligibility and whether automatic mandates are available. The merchant can otherwise initiate verified renewals through checkout. [Razorpay Standard Checkout](https://razorpay.com/docs/payments/payment-gateway/web-integration/standard/integration-steps) · [Razorpay webhook validation](https://razorpay.com/docs/webhooks/validate-test) · [Razorpay Subscriptions](https://razorpay.com/docs/payments/subscriptions)

## Orders, shipping and assets

- Orders store item lines, a recipient/address snapshot, order reference, package dimensions, money and payment allocation. Edits enforce order and shipment state and use optimistic concurrency. Normalize order references within a tenant for deterministic duplicate detection. Bulk actions validate permissions and state for every row.
- ExcelJS imports have a bounded private upload, column mapping, row validation and preview. Persist row-level results and display duplicates before confirmation. Confirmation freezes the accepted rows and enqueues bounded batches. Per-row keys protect retries. Import history and exports remain tenant-scoped. Escape spreadsheet formula inputs in generated error exports.
- Shipment changes use an explicit transition matrix. A typical path is draft, ready, serviceability checked, rate selected, booking pending, booked, AWB assigned, pickup requested, picked up, in transit, out for delivery and delivered. Delivery failed/NDR, reattempts, RTO initiated/in transit/delivered and cancellation follow permitted paths and provider evidence. Some providers combine booked and AWB assignment in one response. Record both facts atomically when applicable. Track unknown, late and duplicate events in history. Advance the current status according to event time and source authority, with explicit exceptions for reattempts and return flows.
- A shipment can have multiple item lines, and an order can be split. Validate allocated quantity transactionally. Before quoting or booking, freeze the sender, recipient and package version. A rate quote is an estimate until a provider confirms actual charges. Track PII and ownership through validated tracking references and authenticated retrieval.
- Use tenant-scoped private asset records for imports, logos, and courier documents. Start with bounded encrypted database blobs for persistence across deploys. Generate merchant PDFs on demand where practical. Serve downloads through authorized endpoints with content type, disposition and byte limits. Model official courier files and internal labels with distinct provenance. Render verified AWBs and real internal references as applicable. A4 1/2/4/8-up, thermal and custom dimensions share layout rules. Record preview, download and print-dialog requests as distinct actions. Browser print history records intent because physical printer completion is unavailable to the web app.

## Work outside requests

MySQL is the durable queue and webhook inbox. Insert jobs in the same transaction as the state that requires them. Use stable deduplication keys for scheduled runs, tenant operations and gateway events. Compiled TypeScript entry points `process-jobs` and `reconcile-tracking` run a bounded number of items and exit. The recurring processor claims due jobs by priority and schedule using a proportionate candidate read and a guarded atomic update on job state, due time and lease. Give each claim an unguessable lease token plus a monotonically increasing claim version, and record attempts separately. Renew a lease only while the caller still owns it. At completion, check ownership inside the transaction that writes internal results. Reclaim expired leases up to the attempt limit. Apply capped exponential backoff with jitter, preserve sanitized errors and send exhausted jobs to dead-letter state. Shared Cron run locks and a unique schedule key prevent overlapping scans and repeated enqueues. Lease expiry handles termination.

Queue delivery is at least once. Side effects use provider idempotency where documented. A timeout after a booking could have been accepted moves the attempt to reconciliation. For providers that lack a reliable lookup and an idempotent retry contract, an operator resolves the result before another submission. Use per-account rate limits, bounded concurrency and stable cursor scans. Track webhooks first where verified and use reconciliation at 09:00 and 18:00 Asia/Kolkata. See [deployment planning](deployment.md) and [courier contracts](courier-integrations.md).

## Delivery operations and analytics definitions

Use indexed SQL aggregates with all report filters applied server-side. Filter each day's UTC range with a half-open interval computed in Asia/Kolkata. Group using the shipment's assigned provider and service. Unknown values render as unavailable. A count of zero represents a known empty result.

| Metric | Definition |
| --- | --- |
| Total shipments and today's shipments | Shipments matching the report filters. Today's shipments use creation time within the current business day. Dispatch uses recorded pickup time in the trajectory chart. |
| Delivered total and delivered today | Total uses completed deliveries in the filtered shipment population. Today's deliveries require a recorded delivered event timestamp within the business day. A delivery state without a usable timestamp can count in total and is excluded from timed metrics. |
| Ready to pick, transit and out for delivery | Ready to pick is an assigned AWB or a requested pickup with no confirmed pickup. Transit and out for delivery are current forward-leg states. |
| Delayed | Non-terminal forward shipment with a documented provider ETA or explicit delivery commitment whose deadline has passed. Flag stale tracking separately using time since last successful observation. Show coverage for shipments with qualifying commitments. |
| Failed/NDR and RTO | Current unresolved delivery-failed or NDR state, and separate return buckets for initiated, moving and returned. Keep event counts separate from shipment counts. |
| Average TAT and on-time rate | Average elapsed pickup-to-delivery time among shipments with both timestamps, with sample size. For on-time rate, use only deliveries with a recorded timestamp and a comparable commitment. Delivery success rate uses delivered divided by resolved forward outcomes, with cohort and denominator visible. |
| Booking success, courier comparison and financials | Measure booking success over resolved attempts and show unresolved separately. Courier comparisons use the same denominators. Report captured and refunded subscription payments, confirmed shipping charges and shipment COD amounts separately. COD collected requires verified remittance evidence. |

Reports include dispatch versus delivery trajectory, daily and courier summaries, cycle time, and operational drill-downs. Admin views add active/suspended counts, approvals, plan distribution, provider/job errors, payment failures and subscription revenue. Notification jobs derive from committed domain events with deduplication and retry. Support tickets retain tenant scope, authorship and response history. Public contact delivery and production email require a verified sender.

## Phase roadmap

Each numbered phase has its own approval checkpoint. Each report records the exact commands, outcomes, database changes, implementation gaps and remaining external dependencies.

| Phase | Delivery | Acceptance evidence |
| --- | --- | --- |
| 0 | Architecture, ERD, REST contract, security, hosting and provider research | Environment evidence, source links and documented production engine decision |
| 1 | Separate app roots, environment parsing, logging, errors, Prisma, health, proxy and typed client | Clean type-checks/builds, live Vite-to-Express smoke run, CORS cases, database readiness against supplied dev credentials |
| 2 | Account registration, sessions, logout, verification/reset, OAuth and rate limits | Cookie/CSRF browser flow, replay and revocation tests, verified OAuth and email staging paths |
| 3 | Tenants, memberships, current tenant resolution, tenant permissions and platform authorization | Two-tenant real database tests across reads, writes, lists, files and admin routes |
| 4 | Public pages, protected portal routes, client and admin layouts, design system | Responsive and keyboard checks, route/deep-link behavior and functional navigation |
| 5 | Registration review, business verification, plan and courier assignment and suspension | Transition and audit tests, approval and assignment concurrency, operator walkthrough |
| 6 | Razorpay checkout, verified payment, renewals, expiry, grace periods and invoices | Razorpay Test Mode evidence, duplicate/out-of-order event cases and financial consistency checks |
| 7 | Order operations and Excel import preview/confirmation | Validation and duplicates under concurrent edits/imports, failed rows, retries, export access |
| 8 | Verified courier capabilities, serviceability, quotes, booking, pickup, cancellation and official labels | Individual provider sandbox acceptance, confirmed AWB persistence and uncertain-outcome reconciliation |
| 9 | Tracking events, dashboard metrics, NDR/RTO, MySQL queue and scheduled reconciliation | Deduplication, cursor/out-of-order handling, lease and retry tests, real staging cron runs |
| 10 | Merchant and official label retrieval, PDF render, layouts and print history | Tenant file authorization, PDF sizing, print preview and sample barcode/QR scans |
| 11 | Client/admin reports, notifications and support | SQL result accuracy, notification deduplication and tenant-scoped ticket workflows |
| 12 | Release review and production rollout | Staging rehearsal, security and performance verification, restoration drill, operational monitoring |
