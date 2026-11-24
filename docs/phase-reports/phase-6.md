# Phase 6 report · Subscription management and Razorpay payments

18 November 2026

## Integration model

The application uses Razorpay Payment Gateway Standard Checkout with the Orders and Payments REST APIs. Monthly and annual terms require a separate owner-initiated order each time. The merchant configures automatic capture in Razorpay. The model uses one-time orders and internal invoices. [Standard Checkout](https://razorpay.com/docs/payments/payment-gateway/web-integration/standard/integration-steps) · [Create an order](https://razorpay.com/docs/api/orders/create) · [Find orders by receipt](https://razorpay.com/docs/api/orders/fetch-all) · [Fetch a payment](https://razorpay.com/docs/api/payments/fetch-with-id) · [Fetch payments for an order](https://razorpay.com/docs/api/orders/fetch-payments)

The owner portal shows available terms, current entitlement, renewal and grace dates, checkout progress and verification, cancellation, payment history and invoice downloads. The platform portal has subscription and payment filters, subscription details and history, administrative holds, billing plan settings, webhook deliveries and reconciliation jobs. Existing platform and tenant guards protect each route independently of navigation.

## Plans and subscriptions

The shared plan model retains existing names, descriptions, availability, internal pricing proposals and courier limits. Billing adds approved monthly and annual amounts in INR paise, checkout enablement, feature text, a grace period, optional included tax basis points and a revision. Checkout starts disabled and grace defaults to three days. A stale revision blocks a checkout or administrative edit. Orders snapshot terms when they are reserved, so later edits affect future checkouts. Paid terms and completed invoices retain their amounts, tax and limits. First checkout uses the assigned plan and the smaller of the assigned and current catalog limits. Later plan changes require current assignments to fit the new limit.

| Current state | Event and next state |
| --- | --- |
| `PENDING_PAYMENT` | A verified capture activates the first term and onboards the business. Failure or authorization without capture leaves it pending. |
| `ACTIVE` | A failed renewal can become `PAST_DUE` during the paid term. End of term applies `GRACE_PERIOD` or `EXPIRED`. Scheduled cancellation ends the term as `CANCELLED`. |
| `PAST_DUE` | Verified renewal restores `ACTIVE`. Access continues through the paid term and its configured grace policy. |
| `GRACE_PERIOD` | Access continues through the configured deadline. Verified payment starts a new term. Unpaid expiry goes to `EXPIRED`. |
| `EXPIRED`, `CANCELLED` | An eligible checkout with verified capture restores access. |
| `SUSPENDED` | A super administrator can release an administrative hold. Access is recalculated using the paid term and grace deadline. A full refund of the current term requires verified payment of a new term. |

The same plan and interval can be renewed during the last 14 days of the paid term. Early renewal extends from the prior end date. After the term ends, an eligible plan or interval change starts a new period when capture is verified. Terms use UTC calendar months or years and clamp the ending day for shorter months. Cancellation ends access without applying grace. Scoped access checks use the actual deadline even before cron has recorded a display state. Existing active businesses without Phase 6 paid terms retain their prior access unless explicitly held. Once a term has been paid, access requires a current entitlement.

## Checkout, webhooks and reconciliation

1. The owner submits a plan and revision with an idempotency key. A tenant lock, one-open-checkout constraint and tenant/key constraint serialize requests. The checkout persists a unique provider receipt before any API call. Network interruptions can be reconciled using that receipt, including before retrying order creation.
2. The browser receives the public key and its order ID. The authenticated, CSRF-protected callback checks HMAC-SHA256 using the stored order ID and payment ID. It verifies provider data, updates the confirmation display and requests reconciliation. Only verified provider observations processed by the worker can activate the business.
3. The raw webhook route verifies the original body using a separate secret before parsing, checks the merchant account, and deduplicates the provider event ID and signed-body digest. It stores minimal event metadata. Supported events are `payment.authorized`, `payment.captured`, `payment.failed`, and `refund.processed`. Other event types are recorded as ignored. The worker refetches the order and payment to check receipt, currency, amount, association and capture status.
4. One transaction records the payment, immutable term and invoice, subscription, onboarding state and audit trail. Unique payment and invoice constraints and the tenant lock prevent duplicate fulfilment. Older failures cannot reverse capture. Refund amounts only move forward. Checkout reconciliation and audited admin retries use the same provider verification path.

[Razorpay webhook validation](https://razorpay.com/docs/webhooks/validate-test) · [Payment webhook events](https://razorpay.com/docs/webhooks/payments) · [Refund webhook events](https://razorpay.com/docs/webhooks/refunds)

## MariaDB data and invoices

The [additive migration](../../backend/prisma/migrations/20261118190000_billing/migration.sql) adds `business_subscriptions`, `billing_checkouts`, `billing_payments`, `billing_invoices`, `billing_webhooks` and `billing_jobs`. It extends `onboarding_plans` and adds readiness marker 5. One subscription row per tenant tracks current entitlement. Immutable checkout snapshots and invoices retain previous terms. Foreign keys and restricted deletion preserve payment relationships. Tenant audit records include transitions and request references. Platform records capture the actor, role, state and reason category on administrative actions.

Invoice numbers are unique references derived from checkout UUIDs. Invoices are issued after authoritative capture and read the checkout snapshot for amount, currency and the configured tax split. A missing tax setting remains unspecified. The owner can download a printable HTML billing record. Statutory invoice and credit-note formats require accounting approval. Provider-confirmed partial and full refunds update payment and invoice status. Refund initiation stays in the merchant's approved Razorpay workflow.

## Operations

`npm --prefix backend run billing:process` runs the compiled cron entry. It claims up to 20 jobs per invocation and stops claiming after 45 seconds. Each claim has a 60-second lease and a unique token. Internal writes and completion are transactional and check the lease at the start of the transaction. Retryable errors use capped exponential backoff with jitter. Exhausted jobs are dead-lettered after eight attempts, and confirmed mismatches are dead-lettered immediately. Open orders poll every 15 minutes for the first day and daily afterward. Verified webhook events enqueue immediately. Lifecycle jobs are scheduled when a paid term starts. Admin retries queue further provider reads. Logs include job IDs and sanitized codes.

Hostinger can run `dist/scripts/process-billing.js` on Node.js 24 on the suggested `*/5 * * * *` UTC schedule, subject to the account's available cadence and quotas. Use the deployed script and private environment file paths. Verify the scheduled process, UTC clock and database privileges in staging. [Hostinger Node.js Cron Jobs](https://www.hostinger.com/support/how-to-run-cron-jobs-for-node-js-websites-at-hostinger/)

Backend environment names are `RAZORPAY_MODE`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `RAZORPAY_PREVIOUS_WEBHOOK_SECRET` and `RAZORPAY_ACCOUNT_ID`. The previous secret is optional for valid retries during rotation. Test and live accounts use separate databases. Only the public checkout key is exposed for launch.

See the [billing endpoint table](../api-documentation.md#phase-6-billing-endpoints) and [deployment and sandbox procedure](../deployment.md#phase-6-billing).

## Verification

The additive migration deployed to both the local test and development databases on MariaDB 11.8.9. Prisma 7 Client generation and schema validation passed. Migration status reported five applied migrations, and `migrate diff --exit-code` found no drift on either schema. The compiled billing processor ran to completion against the loopback test database.

Both production builds, TypeScript checks and ESLint passed. The Vite build emitted the existing Zod comment warnings and produced its prerendered output. Scanning the compiled frontend for backend-only variable names and synthetic secret values found no matches.

| Suite | Result |
| --- | --- |
| Backend foundation | 10 passed |
| MariaDB foundation | 1 passed |
| Authentication | 11 passed |
| Tenancy and platform roles | 8 passed |
| Onboarding | 6 passed |
| Billing against MariaDB | 12 passed, including 11 nested cases |
| Frontend API client | 5 passed |
| Chrome end to end | 14 passed, 0 skipped |

The billing checks verified server pricing and stale revisions, cross-tenant and CSRF enforcement, callback and webhook signatures, merchant association, amount and currency checks, capture and invoice atomicity, deduplication and ordering, expiry and grace, renewal recovery, cancellation, refunds, audit actors, and recovery after an interrupted order and expired job lease. Captured test logs contained no gateway secret sentinels.

Chrome ran the built frontend against Express and MariaDB with the isolated checkout contract fixture. The two new browser scenarios covered interrupted checkout and same-order resume, pending confirmation after the browser callback, server-verified activation, invoice visibility, failure and retry, and support-role denial. The final single-worker run also passed all 12 existing browser cases.

## Remaining verification

Local protocol fixtures use isolated data and never contact Razorpay. Provider-approved Test Mode browser scenarios, webhook delivery, account capture settings, refund behavior and merchant eligibility require authorized Test Mode access. Hosted migration, Checkout content security policy and cron execution require Hostinger staging access. Commercial terms and the invoice, refund and tax treatment require business, legal and accounting approval before launch. The billing portal displays up to 100 eligible plans. An unresolved order must be reconciled before plan change, cancellation or tenant archival. Phase 7 requires explicit approval.
