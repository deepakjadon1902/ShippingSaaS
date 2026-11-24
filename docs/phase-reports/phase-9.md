# Phase 9 — Courier tracking, normalization and reconciliation

## Implementation

Tracking uses confirmed Phase 8 shipments, their saved AWB and provider reference, and the original booking credential for the deployment environment. The selected tenant, active business and courier assignment, paid access, enabled capability with dated evidence, and registered adapter determine eligibility. Retiring the original credential suspends synchronization for its shipments. Historical scans remain readable to authorized users. The shipment booking lifecycle still records booking and cancellation separately from provider tracking status.

The merchant portal exposes `/app/tracking` and `/app/tracking/:shipmentId`. It shows the provider and references, status, scan times, provider-supplied locations and descriptions, last successful synchronization, and stale or unavailable states. A permitted refresh queues durable work and applies a 60-second shipment cooldown. Pending, failed, successful with new scans, and successful with no new scans each have distinct feedback.

`/admin/tracking` uses the existing `platform.couriers.manage` permission. It shows provider capabilities and verification, successful and failed attempts over the last 24 hours, rate limiting, cumulative signature failures, pending and dead-letter jobs, and stale shipments. Admins can retry an eligible dead job or recalculate a shipment status from retained evidence. Both actions create platform audit records. Merchant refreshes create tenant audit records.

| HTTP route under `/api/v1` | Purpose |
| --- | --- |
| `GET /tenants/:tenantId/tracking` | Paginated shipment tracking directory |
| `GET /tenants/:tenantId/tracking/:shipmentId` | Tracking summary in the selected tenant |
| `GET /tenants/:tenantId/tracking/:shipmentId/events` | Paginated timeline for the selected shipment |
| `POST /tenants/:tenantId/tracking/:shipmentId/refresh` | Queue one refresh with `shipments.update` |
| `POST /tracking-webhooks/:credentialId` | Verify a provider delivery and commit the inbox entry and job |
| `GET /platform/tracking` | Provider and job monitoring summary |
| `GET /platform/tracking/jobs?filter=pending\|failed\|dead` | Browse tracking jobs |
| `GET /platform/tracking/stale` | Browse stale tracking records |
| `POST /platform/tracking/jobs/:jobId/retry` | Requeue an eligible dead job |
| `POST /platform/tracking/:shipmentId/reconcile` | Recalculate from saved event history |

## MariaDB migration and status model

The [additive migration](../../backend/prisma/migrations/20261119120000_tracking/migration.sql) appends the `TRACKING_POLL` and `TRACKING_WEBHOOK` job kinds, creates five tables, and adds readiness marker 8. The existing shipment, booking, and audit records remain in place. Compound tenant, provider and shipment foreign keys bind synchronization, scan history, attempts and delivery records to the confirmed shipment. Replay and scan keys have separate unique constraints. All timestamps used for processing are stored in UTC.

| Table | Evidence stored |
| --- | --- |
| `tracking_syncs` | Shipment status projection, last attempt and success times, safelisted failure, manual cooldown and poll activation |
| `tracking_events` | Append-only scan records, time precision and ingestion time, original approved status fields, redacted provider payload projection and deduplication keys |
| `tracking_attempts` | Lease identity, job correlation, attempt outcome, source, time and count of newly accepted events |
| `tracking_deliveries` | Verified delivery key and digest, scoped durable inbox and processing outcome |
| `tracking_provider_meters` | Atomic provider/environment polling quotas and aggregate webhook signature failures |

The internal status vocabulary is `BOOKED`, `PICKUP_SCHEDULED`, `PICKED_UP`, `IN_TRANSIT`, `OUT_FOR_DELIVERY`, `DELIVERY_ATTEMPTED`, `DELIVERED`, `EXCEPTION`, `RTO_INITIATED`, `RTO_IN_TRANSIT`, `RTO_DELIVERED`, and `UNKNOWN`. The adapter explicitly maps provider codes. Unknown scans and scans with a date only or without time remain in history. The status projection uses events with exact timestamps. A confirmed booking supplies the initial `BOOKED` status.

Reconciliation chooses the furthest supported milestone. Within a milestone, the newest provider time wins. This lets an out-for-delivery scan and a delivery-attempt scan succeed one another when the provider reports a later attempt. A newer exception can overlay the forward progress milestones. RTO milestones and terminal scans outrank that overlay. `DELIVERED` and `RTO_DELIVERED` share the highest rank and resolve by provider time, then the stable event fingerprint for an exact tie. Lower-rank or older same-rank evidence cannot displace a later milestone. New evidence is appended, with repeat identifiers and equivalent event fingerprints suppressed across polling and webhook ingestion. Already seen provider event IDs keep their first accepted record.

## Provider documentation and verification

Reviewed public provider documentation on 19 November 2026. Authorized tracking credentials and account access were unavailable for all eight providers in this workspace. Runtime status is `UNVERIFIED` for all eight, and the production registry contains zero enabled tracking adapters. This review established the documented capabilities below. Local Express and Chrome tests used a controlled adapter.

| Provider and official evidence | Polling and identifiers | Webhooks | Environment, authentication, limits and remaining blockers |
| --- | --- | --- | --- |
| Delhivery B2C. [Shipment Tracking](https://one.delhivery.com/developer-portal/document/b2c/detail/order-tracking), [integration FAQ](https://one.delhivery.com/developer-portal/document/b2c/detail/faq) | Documented waybill or order ID lookup. Batches support up to 50 waybills. | Scan Push is documented, with account enrollment. The FAQ describes a retry and tracking API recovery for missed scans. Obtain the applicable callback verification contract. | Staging and separate account tokens are documented. Requests use token authentication. Production documents 750 requests per five minutes per IP and at least 30 seconds before resuming after throttling. Need authorized account access, test AWBs and verified callback security. |
| DTDC. [Tracking support guide](https://www.dtdc.com/support-service-guide/), [enterprise logistics](https://www.dtdc.com/b2b-enterprise/) | Official customer tracking uses a consignment number or AWB. Scheduled API polling remains unconfirmed for the intended enterprise product. | Unconfirmed. | Authorized enterprise API documentation, sandbox access, authentication, limits and retry behavior remain unconfirmed. |
| Shree Maruti. [InnoFulfill](https://shreemaruti.com/innofulfill/), [official FAQ](https://shreemaruti.com/faqs/) | InnoFulfill documents live tracking and custom REST integration. The specific tracking endpoint, required API reference and polling contract remain unconfirmed. | Customer status notifications are documented. The integration webhook contract remains unconfirmed. | Need the product-specific contract, test access, authentication and quota/retry details. |
| Ekart. [Technical integration FAQ](https://www.ekartlogistics.in/faq) | Ekart provides partner API documentation during onboarding. Public order tracking and AWB generation are described. Scheduled polling and API identifiers remain unconfirmed. | Unconfirmed. | Need the official partner contract and authorized access. Sandbox, authentication, rate limits and retries remain unconfirmed. |
| Shadowfax Forward. [Tracking](https://developer.shadowfax.in/docs/forward-logistics/tracking), [callbacks](https://developer.shadowfax.in/docs/forward-logistics/callbacks), [authentication](https://developer.shadowfax.in/docs/reference/authentication), [rate limits](https://developer.shadowfax.in/docs/reference/rate-limits) | AWB tracking is documented. The provider prefers callbacks or bulk lookups to frequent per-shipment polls. | Registered HTTPS callbacks use an account-specific payload template. The public contract expects 200 within ten seconds and directs clients to polling for missed callbacks. The callback signature method remains unconfirmed. | Staging and Forward token/OAuth2 client credentials are documented. Limits vary by client and environment. Public guidance calls for exponential backoff on 429 and 5xx, capped at 60 seconds. Need account access, a verified callback authentication method, and the account-specific template and quota. |
| Blue Dart. [Business integrations](https://api.bluedart.com/business-integrations), [ShopTrack and PackTrack specification](https://api.bluedart.com/documents/20182/25161/a.pdf/2a44bf9b-4f8c-43c0-b9f7-4d38874ab63c) | ShopTrack and PackTrack document programmatic lookup by waybill or customer reference. Confirm the current product and approved polling schedule. | Unconfirmed. | The integration requires a valid Blue Dart account number. The account-specific credentials, sandbox availability, current tracking authentication details and limits/retries require confirmation. |
| India Post. [Contractual parcel](https://www.indiapost.gov.in/mailproducts/premiumservices/businessparcel), [Speed Post FAQ](https://www.indiapost.gov.in/speedpost/faqs), [customer services](https://www.indiapost.gov.in/personas/customers) | Article tracking and API integration for eligible bulk customers are documented. The API identifier, endpoint and scheduled polling terms are product-specific and unconfirmed. | Unconfirmed. | Need a contractual account and its technical specification, authorized test access, authentication and limits/retries. |
| TrackCourier.io. [Tracking and webhook API](https://api.trackcourier.io/docs), [plan allowances](https://api.trackcourier.io/pricing) | Lookup uses a supported courier code and tracking number. The service follows most shipments after lookup and documents polling for lookup-only carriers. | Account-managed test and live webhooks use an HMAC-SHA256 signature over the raw body. The service documents up to five retries after the first delivery. | API-key authentication and test-mode webhooks are documented. Plan allowances apply. A separate polling sandbox and an account-specific request ceiling remain unconfirmed. Need authorized credentials, exact vendor and carrier mapping, and an approved way to bind the aggregator to shipments booked with another courier. The Phase 8 tracking-only catalog restriction remains in place. |

## Security and resilience

- The merchant routes use the existing session, selected-business and permission guards. Cookies, trusted mutation origin and CSRF checks apply to merchant and platform writes. Queries and foreign keys scope tracking records to the tenant and confirmed shipment.
- Webhooks use a dedicated raw-body route with a 32 KiB ceiling and compression disabled. The registered adapter verifies the exact bytes before parsing any event. The credential, active assignment and original booking resolve the tenant. Only a valid signature, a valid bounded payload and a matching shipment reach the inbox transaction. The adapter can select a supported success code after durable acceptance.
- Only approved event fields are retained. Each batch has at most 100 events. Descriptions and locations have length caps, with controls, markup, URLs, email addresses, phone-like strings and configured secret values removed. The retained event JSON carries the original approved event fields and source timestamp, and the provider status is normalized separately. Inbox payloads are cleared after worker processing. Replay digests and masked outcomes remain available for audit. APIs return explicit fields, and the UI renders carrier text as text.
- HTTP logs contain a request ID, method, response status and duration. Job logs contain the job ID and a safelisted outcome. Invalid signatures increment a fixed provider/environment counter.
- Neither the tracking API nor the webhook payload can set a server-side destination. Authorized drivers own their HTTPS endpoints, response byte limit and credential rules. Driver-specific URL, response, signature and rate behavior will require verification during onboarding.
- Claiming is atomic, with a 60-second lease and stale-job recovery. The worker uses a tenant lock and claim token to fence event writes, projection updates, job outcomes and delivery completion. Failure outcomes preserve prior evidence. Rate-limit, temporary and invalid-response failures back off from 30 seconds up to one hour, honor bounded retry hints and exhaust after eight claims. Authentication, configuration and permanent failures go to dead letter. Cancellation, terminal evidence and ineligibility stop routine polling.

## Hostinger job scheduling

The existing finite worker runs tracking alongside the billing, import and courier jobs. An invocation discovers at most 20 eligible shipments and starts at most 20 jobs within a 45-second dispatch window. Provider calls have a seven-second deadline in the application runtime. Poll quotas are shared in MariaDB by provider and environment, defaulting to five calls per minute until an approved driver supplies a lower or higher bound. Healthy nonterminal shipments are scheduled 30 minutes after a successful poll. The monitoring screen marks nonterminal tracked shipments stale after two hours. [Hostinger Node.js Cron Jobs](https://www.hostinger.com/support/how-to-run-cron-jobs-for-node-js-websites-at-hostinger/)

From the project root in a configured environment, build and invoke the shared worker.

```sh
npm --prefix backend run build
npm --prefix backend run jobs:process
```

For a separate Hostinger backend deployment, use the Node 24 executable and absolute paths shown in that site's hPanel. Replace the sample account and backend domain below with the actual staging values. Load secrets from the private config directory. Apply the MariaDB migration before starting the updated API or worker.

```sh
/opt/alt/alt-nodejs24/root/bin/node --env-file=/home/u123456789/domains/api.example.com/hbuilds/config/.env /home/u123456789/domains/api.example.com/hbuilds/current/nodejs/dist/scripts/process-billing.js
```

Set the proposed schedule to `*/5 * * * *` UTC in hPanel after authorized staging validation. Use the separate development, staging and production databases and the corresponding vault configuration. Hosted verification still requires account access, real Node and environment paths, managed MariaDB migration permissions, the site's actual connectivity and TLS/private-network settings, and the scheduled process output. The Phase 9 run used local MariaDB and did not modify hosted infrastructure.

## Verification

Prisma 7.10.1 validated the schema and generated the client. Local MariaDB 11.8.9 recorded all eight migrations in both `shipping_foundation_dev` and `shipping_foundation_test`. The Phase 9 migration applied to both databases. `prisma migrate status` reported both current, and `prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code` returned zero differences for each.

| Verification command | Result |
| --- | --- |
| Backend `npm run build`, `tsc --noEmit`, `npm run lint` | Passed |
| Frontend `npm run build`, `npm run typecheck`, `npm run lint` | Passed. Vite removed two misplaced dependency annotations in Zod during Rollup bundling. |
| Backend `npm test` | 10 passed |
| Backend `npm run test:db` | 1 passed |
| Backend `npm run test:auth` | 11 passed |
| Backend `npm run test:tenancy` | 8 passed |
| Backend `npm run test:onboarding` | 6 passed |
| Backend `npm run test:billing` | 12 passed |
| Backend `npm run test:orders` | 8 passed |
| Backend `npm run test:shipments` | 8 passed |
| Backend `npm run test:tracking` | 7 passed, including 6 nested cases |
| Backend `npm run jobs:process` | Compiled entry completed successfully against loopback MariaDB |
| Frontend `npm test` | 5 passed |
| Frontend `npm run test:browser -- --workers=1 --timeout=90000 --trace=retain-on-failure` | 18 passed. One Phase 9 tracking flow and all 17 Phase 1–8 browser regressions. |

The tracking integration suite ran through Express against the migrated local database. It exercised tenant and object permissions, database foreign keys, refresh cooldown, provider quota concurrency, signed raw delivery validation, replay, payload limits, redaction, distinct credential accounts, expired leases, bounded retries, retired credentials, dual-source deduplication, deterministic terminal reconciliation and administrative audit records.

The Chrome run used `PLAYWRIGHT_CHANNEL=chrome` with `BILLING_BROWSER_FIXTURE=1`, `COURIER_BROWSER_FIXTURE=1`, `TRACKING_BROWSER_FIXTURE=1`, and the dedicated loopback `TEST_DATABASE_URL`. It used the built frontend with the actual API client and running Express endpoints. The new case verified manual refresh, durable timeline updates with provider time and location, unverified and unavailable states, inert provider text, and the admin permission boundary.

## Remaining verification

Provider sandbox verification requires authorized account access and each blocked item in the provider matrix. Hostinger staging access and verification remain outstanding. The workspace had no Git metadata for a tracked diff.
