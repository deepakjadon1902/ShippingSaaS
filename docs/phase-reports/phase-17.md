# Phase 17 — Notifications, Email and Communication System

Status: complete for local development only. No Hostinger access, production database, real customer data, real email send, Resend account, or provider webhook was used.

## Scope and preserved behavior

The audit confirmed that authentication mail transport, Phase 6 billing payment/audit jobs, shipment/tracking jobs, tenant audit events and the existing finite MariaDB worker already existed. Phase 17 adds a communication layer around those boundaries; it does not replace authentication token issuance, recreate subscription billing, or move React anywhere near MariaDB.

Existing authentication mail remains on its established transport and test capture. Existing billing notifications/audits remain authoritative for subscription state. New business notifications are emitted only from durable source transactions and are delivered asynchronously.

## Durable communication architecture

The additive Prisma/MariaDB migration `20261125150000_notifications` adds:

- `NotificationEvent`: unique event key, optional tenant, category/kind, minimal JSON payload, processing state, attempts and timestamps.
- `Notification`: tenant/user-scoped in-app item with title, body, safe relative link, unread/read timestamp and a unique event-recipient key.
- `NotificationPreference`: user + tenant + category channel preferences. `SECURITY` and `ACCOUNT` are mandatory and cannot be disabled.
- `NotificationEmail`: versioned rendered subject/text/HTML, recipient, idempotency key, correlation ID, provider message ID, state, retry metadata and timestamps.
- `NotificationDeliveryEvent`: provider event dedupe and out-of-order evidence.
- `NotificationTemplate`: versioned template catalog storage for future approved template administration.

`emitNotification` is called with the source transaction. It creates one event and schedules `NOTIFICATION_DISPATCH` in the same transaction; a rollback leaves no event, notification or delivery job. Dispatch resolves explicit recipients or active tenant members, rechecks membership and preferences, creates deduplicated in-app rows, renders HTML-escaped template variables and queues `EMAIL_DELIVERY` only when the email channel is enabled.

The finite worker now handles `NOTIFICATION_DISPATCH`, `EMAIL_DELIVERY` and `EMAIL_STALE` alongside existing queues. Generic targeted legacy job claims exclude communication queues, while the worker explicitly selects them, preventing old billing/courier callers from accidentally consuming a notification job.

## Event integrations

The following real local source mutations emit durable events:

- Existing-account team invitations emit a `TEAM` event linking to `/app/team`. The established manual invite flow remains available for an email address without an existing account.
- Confirmed shipment booking emits `SHIPMENT_BOOKED` and confirmed cancellation emits `SHIPMENT_CANCELLED`, both linked to the tenant shipment.
- Financial reconciliation emits a `FINANCIAL` review event for unmatched, duplicate or otherwise unresolved remittance evidence.

The event service is ready for order, tracking and billing event producers without duplicating those modules. Broader event copy and recipient decisions remain explicit product work rather than invented behavior.

## Delivery, templates and provider boundary

The local catalog contains a versioned `general` template with required title/body variables. Rendering escapes HTML-sensitive values, and text output is retained separately. Resend is an optional adapter: an accepted HTTP response records `SENT` and provider ID only; it never claims `DELIVERED`. Temporary 408/429/5xx or transport failures retry with bounded exponential delay until the existing maximum attempt policy, then become `FAILED`. Unconfigured credentials remain `UNKNOWN` and are visible for authorized operator action.

`POST /api/v1/webhooks/notifications/delivery` accepts a normalized, HMAC-SHA256 signed delivery payload under `X-Notification-Signature` when `NOTIFICATION_WEBHOOK_SECRET` is configured. Provider adapters can map their approved contract into this payload. Provider event IDs are unique, and rank-based state transitions ignore stale/out-of-order events. The route is intentionally not claimed as a Resend-specific contract until a provider account and documentation are authorized.

## Tenant and platform APIs

Tenant routes are mounted under the active tenant boundary:

- `GET /tenants/:tenantId/notifications`
- `GET /tenants/:tenantId/notifications/unread-count`
- `POST /tenants/:tenantId/notifications/:notificationId/read`
- `POST /tenants/:tenantId/notifications/read-all`
- `GET/PATCH /tenants/:tenantId/notification-preferences`

The client portal includes a polling notification bell, unread count, deep links, mark-read and mark-all-read actions, and optional channel settings. Mutation calls use the existing CSRF/session helper. Security/account categories are server-enforced and cannot be disabled by a crafted request.

Platform routes are separate and permissioned:

- `GET /platform/communications`
- `GET /platform/communications/summary`
- `POST /platform/communications/:emailId/retry`

The platform portal now has a Communications monitor showing delivery states, attempts, safe provider metadata and authorized retry for `FAILED`/`UNKNOWN` records. Message bodies are not returned by the monitor.

## Security and integrity

- Tenant and user filters are enforced server-side; cross-tenant notification reads and state changes return no affected rows.
- CORS and session authentication remain separate from authorization. Platform read/write permissions are `platform.communications.read` and `platform.communications.manage`.
- CSRF protection covers portal mutations. Webhooks use raw-body HMAC verification before JSON parsing.
- Event keys, event-recipient keys, email idempotency keys and provider event IDs are unique.
- HTML variables are escaped; notification payloads contain only the approved message/link fields and correlation ID.
- No database credentials or provider secrets are present in frontend code or source-controlled environment files.

## Files added or changed

Backend additions include `backend/src/modules/notifications/{service,router,templates,webhooks}.ts`, the Prisma migration, notification tests and worker wiring. Existing tenancy, shipment, financial, permissions, app/server and browser fixture files were extended. Frontend additions include `notifications-api.ts`, `platform-notifications-api.ts`, `NotificationBell.tsx`, `AdminCommunications.tsx`, portal navigation/wiring, styles and the focused Chromium test.

## Verification evidence

- MariaDB: `11.8.9-MariaDB`, loopback-only local service.
- Prisma 7.10.1 generation and validation: passed. The migration was applied to the isolated `shipping_phase15_test` and `shipping_phase16_full_test` databases.
- Backend typecheck, lint and production build: passed after the final queue/webhook changes.
- Frontend typecheck, lint and production build: passed. Build used a temporary HTTPS placeholder API origin; no environment file was changed. The only build output was the two existing Zod Rollup annotation warnings.
- Backend `npm test`: 58 passed, including 8 Phase 17 notification tests. The focused notification command also passed 8/8.
- Non-duplicated Phase 1–16 integration regression: 80 passed (database 1, auth 11, tenancy 8, onboarding 6, billing 12, orders 8, shipments 12, tracking 7, labels 6, dashboard 7, readiness 2). The separate financial command passed 16/16 and is already included in the unit count.
- Distinct backend checks represented by the final evidence: 138 (`npm test` 58 plus the 80 non-duplicated integration checks). The notification and financial commands were rerun independently and passed 8/8 and 16/16.
- Frontend unit/component tests: 8 passed.
- Focused Chromium workflow: 1 passed. It created a local merchant, seeded a real MariaDB-backed notification, opened the built portal bell, verified the message and marked all read.

## Remaining blockers and limitations

- No Hostinger credentials or production access were used. Production connectivity, provider delivery, webhook authenticity against a real provider, DNS, HTTPS certificates and deployment remain intentionally unverified.
- No real email was sent. Resend is configuration-gated; `SENT` means provider acceptance and `DELIVERED` requires a signed normalized delivery event.
- Invitations to unregistered email addresses continue to use the existing manual/auth flow until an approved direct-recipient email policy is defined.
- The event catalog is intentionally limited to the integrations listed above. Additional order/tracking/payment copy and recipient policy should be approved before expansion.
- Tenant isolation is enforced for this phase's notification records and routes; broader product authorization remains subject to the existing Phase 22 audit/hardening plan.

Phase 18 is not started. Approval is required before further communication features or the next phase.
