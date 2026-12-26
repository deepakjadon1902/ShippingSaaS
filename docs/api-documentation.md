# REST API conventions

Public API namespace is `/api/v1` in both environments. Development uses the Vite `/api` proxy and relative requests. Production uses an HTTPS base URL configured by `VITE_API_BASE_URL`. The frontend wrapper uses Fetch with credentials, passes AbortSignals from React Query, and normalizes transport and protocol errors. Private-cache invalidation can subscribe to the unauthorized callback when sessions and tenant selection are implemented.

## Phase 1 routes

| Method and path | Result |
| --- | --- |
| `GET /api/v1/health/live` | 200 with `{ data: { status: "ok" } }`. |
| `GET /api/v1/health/ready` | 200 with `{ data: { status: "ready" } }` when the Prisma client reads the latest migrated MariaDB baseline. A missing database, schema, or timed-out check returns 503 with `DATABASE_UNAVAILABLE`. |
| `GET /api/v1/auth/session` | Compatibility endpoint. Returns `{ data: { userId } }` for a current session and 401 for anonymous callers. |

The health paths reject unknown query parameters with 422. API responses carry `X-Request-ID` and `Cache-Control: no-store`. A disallowed origin receives 403 without a CORS grant. An allowlisted browser preflight may receive 204 before route authorization.

## Phase 2 authentication

All paths below are relative to `/api/v1/auth`. POST requests require JSON, an approved `Origin`, and `X-CSRF-Token` from `GET /csrf`. Include credentials in browser requests.

| Method and path | Input and outcome |
| --- | --- |
| `GET /csrf` | 200 with `csrfToken` and `googleEnabled`. Anonymous requests may receive an HttpOnly CSRF cookie. |
| `POST /register` | `name`, `email`, `phone`, `businessName`, `password`, `passwordConfirmation`. 201 with the email delivery status. A registration conflict uses 409. |
| `POST /login` | `email`, `password`. 204 sets a rotated session cookie, or 401 for invalid credentials. |
| `GET /me` | 200 returns current profile, verified status and connected sign-in methods. 401 when a valid session is absent. |
| `POST /logout` | Empty body or empty object. 204 revokes and clears the session. |
| `POST /verify-email` | `token`. 204 consumes a valid link. Invalid, expired and used links return 400 with a common error. |
| `POST /resend-verification`, `POST /forgot-password` | `email`. 202 returns `{ data: { status: "accepted" } }` regardless of account eligibility. |
| `POST /reset-password` | `token`, `password`, `passwordConfirmation`. 204 consumes the link and invalidates sessions. Invalid links return 400. |
| `GET /google` | 302 to Google with a browser-bound attempt cookie. 503 when unconfigured. |
| `POST /google/link` | `password` from a signed-in, verified email account. 200 returns a Google authorization URL with a bound attempt cookie. |
| `GET /google/callback` | Validates the provider response and consumes state. 303 redirects to a fixed frontend route. Unrecognized or replayed state returns 400. |

Validation errors can include `fieldErrors`. Rate limits return 429 with `Retry-After`. See [authentication configuration](authentication.md).

## Requests, responses and validation

- JSON success bodies use `{ data, meta? }`. Errors use `{ error: { code, message, fieldErrors?, requestId } }`. For example, malformed shipment input yields `VALIDATION_FAILED` with safe field paths and messages. Include the server-generated correlation ID in response headers and sanitized logs. Successful operations without a representation may return 204. Binary exports use an explicit media type and safe download filename.
- Apply Zod to params, query, body and integration payloads. Bound batch size, filters, date ranges and limit. Use JSON strings for money and UTC ISO 8601 timestamps for instants. Return dates without fake times when the source provides only a local date. Unknown data is `null` where the field applies.
- Return 400 for malformed input, 401 for missing/invalid session, 403 for a denied action on authorized scope, 404 for a missing or out-of-scope record and 409 for stale writes, duplicate references, conflicting idempotency keys or invalid transitions. Use 413 for size limits, 422 for invalid typed input, 429 with retry timing when available, and sanitized 500/503 for internal/unavailable dependencies.
- List APIs use a bounded `limit`, opaque `cursor`, allowed sorts and filters. Use an immutable tie-breaker and validate cursor scope, direction and filters before use. Permissions are checked on every page. Offer specific SQL aggregate endpoints for reports.
- Require an `Idempotency-Key` for booking, import confirmation and payment initiation. Scope it by tenant and operation, bind a request digest, replay the stored outcome or current operation status for the same normalized input, and reject different input under the same key. Use `202 Accepted` with a status resource for queued work. Use entity versions or `If-Match` for concurrent edits.
- Tenant routes use the server-resolved membership. Administrative and webhook routes have separate middleware chains. Cross-origin browser calls use an explicit allowlist and credentials. Require CSRF tokens on browser mutations including login and registration, using a short-lived anonymous state for pre-session forms. Webhooks require raw-byte authentication or another provider-documented verification contract.

## Planned route groups

| Scope | Planned surface |
| --- | --- |
| Infrastructure, Phase 1 | Liveness and time-bounded readiness are implemented as described above. |
| Authentication, Phase 2 | The API paths are implemented as described above. |
| Tenant access, Phase 3 | `GET /tenants` lists the session user's memberships. `POST /tenants/select` validates and persists the active selection. Tenant resources use an explicit tenant path under `/tenants/:tenantId` as a scope selector and verify it against the current session context. |
| Website and administration, Phases 4–6 | Public plan listing, public contact submission when delivery is configured, admin onboarding decisions and assignments, and tenant checkout, payments and invoices. |
| Operations, Phases 7–10 | Tenant orders, imports and previews, shipments, serviceability, quotes, bookings, tracking events, pickups, cancellations, labels, print history and delivery reports. |
| Reporting and support, Phase 11 | Tenant and admin report endpoints, notifications and acknowledgement, support tickets and replies. |
| External ingress, Phases 6 and 9 | Isolated provider/gateway routes under `/webhooks`. Verify origin by connector contract, durably deduplicate accepted messages and respond within provider deadlines. |

A later phase will publish request and response examples for its approved routes. Exceptions to the JSON body convention include OAuth redirects, file streams and body-free successes.

## Phase 3 tenant and platform endpoints

All routes are relative to `/api/v1`. Use authenticated cookies, exact allowed origin and a session-bound CSRF token on writes. `GET /tenants` lists the signed-in user's active memberships. The list, roster, invitation and platform list/audit routes return `{ data: { items, nextCursor } }` and accept bounded `limit` and optional UUID `cursor`.

| Route | Input and result |
| --- | --- |
| `POST /tenants` | Verified email. `name`, optional `contactEmail` and `contactPhone`. 201 returns the new pending business profile. |
| `GET /tenants/active` | 200 with the verified selection and permissions or null. |
| `POST /tenants/select` | `tenantId`. 200 returns the selected profile, role and permissions. |
| `GET /tenants/:tenantId` | 200 returns the selected profile, role, effective permissions and manageable roles. |
| `PATCH /tenants/:tenantId` | Profile fields. 200 returns the updated profile. |
| `DELETE /tenants/:tenantId` | Empty body or object. 204 after owner archival. |
| `GET /tenants/:tenantId/members` | 200 returns the selected business's current roster. |
| `PATCH /tenants/:tenantId/members/:userId` | `role` and/or `status` (`ACTIVE`, `SUSPENDED`). 200 returns the updated member. |
| `DELETE /tenants/:tenantId/members/:userId` | Empty body or object. 204 after membership removal. |
| `GET /tenants/:tenantId/invitations` | 200 returns invitations the caller may manage. |
| `POST /tenants/:tenantId/invitations` | `email`, `role`. 201 returns invitation metadata and a one-time share token. |
| `DELETE /tenants/:tenantId/invitations/:invitationId` | Empty body or object. 204 after revocation. |
| `POST /tenants/invitations/accept` | `token` and a session for the invited, verified email. 200 returns the joined business summary. |
| `GET /platform/tenants` | 200 returns minimal summaries for super and support administrators. |
| `GET /platform/me` | 200 returns the signed-in administrator's current platform role and permission codes. An anonymous request receives 401. A session without a platform grant receives 403. |
| `PATCH /platform/tenants/:tenantId/status` | Super administrator. `status` (`ACTIVE`, `SUSPENDED`, `ARCHIVED`). 200 returns the updated business summary. |
| `GET /platform/audit` | Super administrator. 200 returns platform audit events. |

An absent session returns 401. Missing or unselected business scope returns 404. Missing permissions and unavailable destinations return 403. Invalid input returns 422, and a refused status change or last-owner change returns 409. See [authorization and lifecycle rules](tenancy.md).

## Phase 5 onboarding endpoints

Paths are relative to `/api/v1`. Writes require the existing session, approved origin and CSRF token. Application commands marked **key** also require a UUID in `Idempotency-Key`.

| Method and path | Result |
| --- | --- |
| `GET /tenants/:tenantId/onboarding` | Owner-scoped application, latest submission, verified email status, plan options and active assignments. |
| `GET /tenants/:tenantId/onboarding/history` | Owner-scoped history with paginated `limit` and `cursor`. |
| `POST /tenants/:tenantId/onboarding` | **key**. Legal name, contact name, phone, business type, address, estimated monthly volume, optional GSTIN and requested plan, and required response when information was requested. Returns 204. |
| `GET /platform/tenants` | Existing summary directory, now with `q` and `status` filters alongside pagination. |
| `GET /platform/applications` | Admin application list with optional `q`, `state`, `limit` and `cursor`. |
| `GET /platform/applications/:tenantId` | Admin business, application, latest submission, assigned plan and providers. |
| `GET /platform/applications/:tenantId/history` | Paginated application events with administrator context. |
| `GET /platform/applications/:tenantId/submissions` | Paginated submission versions with `limit` and optional prior revision in `before`. |
| `POST /platform/applications/:tenantId/review` | **key**. `decision` (`APPROVE`, `REJECT`, `REQUEST_INFORMATION`), expected `revision`, and `reason` when required. Returns 204. |
| `PUT /platform/applications/:tenantId/plan` | **key**. `planId`. Returns 204. |
| `POST /platform/applications/:tenantId/assignments` | **key**. `providerId`. Returns 204. |
| `PATCH /platform/applications/:tenantId/assignments/:providerId` | **key**. Boolean `active`. Returns 204. |
| `POST /platform/applications/:tenantId/payment-pending` | **key**. Empty object. Returns 204 after handoff validation. |
| `GET /platform/plans`, `POST /platform/plans`, `PUT /platform/plans/:planId` | Paginated plan catalog, create and update. |
| `GET /platform/providers`, `POST /platform/providers`, `PUT /platform/providers/:providerId` | Paginated courier catalog, create and update. The response excludes verification references. |
| `PATCH /platform/providers/:providerId/capabilities/:kind` | Boolean `enabled`, subject to verified evidence and provider policy. Returns 204. |

See the [onboarding transition and permission rules](onboarding.md). Phase 5 records the handoff to the billing workflow described below.

## Phase 6 billing endpoints

Paths are relative to `/api/v1`. Owner endpoints require the selected business and `billing.read` or `billing.manage`. Platform routes require `platform.subscriptions.manage`. Browser mutations retain trusted-origin and session-bound CSRF checks. List routes take `limit` and `cursor` and return `{items, nextCursor}`.

| Path | Behavior |
| --- | --- |
| `GET /tenants/:tenantId/billing` | Current entitlement, pending checkout, and eligible terms. Only launchable checkouts expose the public key and order ID. |
| `POST /tenants/:tenantId/billing/checkout` | UUID `Idempotency-Key`. Body `planId`, `planRevision`, `interval` (`MONTHLY` or `ANNUAL`). Returns the existing or new attempt. 202 means the attempt is saved and the order is being linked. |
| `POST /tenants/:tenantId/billing/checkout/:checkoutId/confirm` | Body `cashfree_order_id`, optional `cf_payment_id`. The server fetches and validates the Cashfree order/payment; browser success is never trusted. Returns 202 after validation. |
| `POST /tenants/:tenantId/billing/cancel` | Empty object. Schedules cancellation at the end of the term. Returns 204. |
| `GET /tenants/:tenantId/billing/payments`, `.../invoices`, `.../history` | Paginated payment, invoice and lifecycle records. |
| `GET /tenants/:tenantId/billing/invoices/:invoiceId/download` | Authorized printable HTML billing record. |
| `GET /platform/billing/plans/:planId` | Billing terms and revision. Phase 5 plan routes continue to manage identity, description and assignment limit. |
| `PUT /platform/billing/plans/:planId` | `billingRevision`, `billingEnabled`, `monthlyAmount`, `annualAmount`, `billingFeatures`, `graceDays`, `taxBasisPoints`. Prices use INR paise. Unavailable intervals and unconfigured tax are `null`. |
| `GET /platform/billing/subscriptions`, `.../payments` | Paginated list with optional `q` business-name filter and `state`. |
| `GET /platform/billing/subscriptions/:tenantId`, `.../:tenantId/history`, `.../:tenantId/invoices` | Subscription details, audited history and invoices. |
| `PATCH /platform/billing/subscriptions/:tenantId/hold` | `suspended` and `reason` (`ACCOUNT_REVIEW` or `ACCOUNT_RESOLVED`). Audited hold or release. Returns 204. |
| `GET /platform/billing/jobs`, `.../webhooks` | Paginated reconciliation and inbox status. Jobs support `state` and `kind`. |
| `POST /platform/billing/jobs/:jobId/retry` | Empty object. Requeues eligible work. Returns 202. |
| `POST /webhooks/cashfree` | Provider-to-server only. Validates the exact raw JSON with `x-webhook-timestamp` and `x-webhook-signature`, stores an idempotent inbox event, and queues reconciliation. Returns 202 after durable acceptance or duplicate acknowledgment. |

See the [subscription lifecycle, invoice model and reconciliation design](phase-reports/phase-6.md).

## Phase 7 orders and workbook endpoints

All paths are relative to `/api/v1`. Tenant routes require the selected active business with the appropriate permission. Writes require a trusted origin and CSRF. Order mutations use a UUID `Idempotency-Key`. Successful pages return `items` and `nextCursor`.

| Path | Behavior |
| --- | --- |
| `GET /tenants/:tenantId/orders` | `orders.read`. Search `q`, `state`, `paymentMode`, UTC `from` and inclusive `to`, `cursor` and `limit`. |
| `GET /tenants/:tenantId/orders/export` | `orders.export`. Same filters, up to 500 rows, as `.xlsx`. |
| `POST /tenants/:tenantId/orders` | `orders.create`. Order input with item array. Money and dimensions are decimal strings. Returns the new draft ID. |
| `GET /tenants/:tenantId/orders/:orderId` | `orders.read`. Full order and lines. |
| `GET /tenants/:tenantId/orders/:orderId/history` | `orders.read`. Paginated events using `before` revision and `limit`. |
| `PUT /tenants/:tenantId/orders/:orderId` | `orders.update`. Body `{revision, order}`. Updates a draft and returns 204. |
| `PATCH /tenants/:tenantId/orders/:orderId/state` | `orders.update` for confirmation and readiness. `orders.delete` for cancellation. Body `{revision, change: {to, reason?}}`. Returns 204. |
| `POST /tenants/:tenantId/orders/:orderId/duplicate` | `orders.create`. Body `{merchantNumber}`. Returns a fresh draft ID. |
| `PATCH /tenants/:tenantId/orders/bulk` | Same state permissions. Body `{orders: [{id, revision}], change}`. At most 25 orders. Returns 204. |
| `GET /tenants/:tenantId/order-imports/config`, `.../template` | `orders.create`. Current limits and column definitions, or the downloadable `.xlsx` template. |
| `POST /tenants/:tenantId/order-imports/preview` | `orders.create`. Raw `.xlsx` MIME body with `filename` and optional JSON `mapping` query values. Upload identity is tenant, file digest and mapping. |
| `GET /tenants/:tenantId/order-imports`, `.../:importId` | `orders.create`. List with `cursor` and `limit`, or one import result. |
| `GET /tenants/:tenantId/order-imports/:importId/rows`, `.../:importId/failed` | `orders.create`. Preview/result rows with `after` and `limit`, or the failed-row workbook. |
| `POST /tenants/:tenantId/order-imports/:importId/confirm` | `orders.create`. Empty object. Idempotent per import. Returns 202 for remaining background work or 200 for a terminal result. |
| `GET /platform/order-imports/jobs` | `platform.settings.manage`. Bounded background job status. Optional `state`, default `DEAD`. |

## Phase 8 courier and shipment endpoints

Paths are relative to `/api/v1`. Tenant requests use the selected active tenant and operational entitlement. Mutations use the existing session and CSRF checks. Booking, pickup and cancellation require a UUID `Idempotency-Key` and return an operation record. Shipment history and provider result lists use bounded cursor pagination.

| Path | Behavior |
| --- | --- |
| `GET /tenants/:tenantId/shipping/ready` | Confirmed and ready orders without an active shipment or open booking. |
| `GET /tenants/:tenantId/shipping/providers` | Assigned providers, configured capability and availability. |
| `POST /tenants/:tenantId/shipping/serviceability` | `{orderId, providerId}`. Checks the provider and returns availability, limitations, source and time. |
| `POST /tenants/:tenantId/shipping/quotes` | `{orderId, providerId}`. Obtains and persists a provider quote with assumptions and expiry. |
| `POST /tenants/:tenantId/shipping/bookings` | `{orderId, providerId, quoteId?, serviceCode?}`. Creates or replays a durable booking request. Adapter contract determines quote requirements. |
| `GET /tenants/:tenantId/shipments`, `.../:shipmentId` | Tenant-owned confirmed shipments, including cancelled history. |
| `POST /tenants/:tenantId/shipments/:shipmentId/pickups` | `{from, to}` ISO UTC collection window. |
| `POST /tenants/:tenantId/shipments/:shipmentId/cancel` | Reason category `CUSTOMER_REQUEST`, `ORDER_CHANGE`, `DUPLICATE_REQUEST` or `OTHER`. |
| `GET /tenants/:tenantId/shipping/operations`, `.../:operationId` | Booking, pickup and cancellation state, optionally filtered by `kind` or `shipmentId`. The detail includes recent history. |
| `GET /platform/courier-integrations` | Provider documentation, capability flags and registered adapter status. |
| `GET /platform/courier-credentials/:tenantId` | Assignment and credential status, encryption availability and health. |
| `PUT /platform/courier-credentials/:tenantId/:providerId` | Validated adapter-specific credential object, mode and registered pickup PIN. Writes an encrypted version. |
| `DELETE /platform/courier-credentials/:tenantId/:providerId?environment=...` | Retires the active credential. |
| `GET /platform/courier-operations` | Redacted operational monitoring with optional kind and state filters. |
| `POST /platform/courier-operations/:operationId/reconcile` | Queues provider lookup, with actor audit. |

See the [Phase 8 report](phase-reports/phase-8.md) for the provider matrix and eligibility rules.
