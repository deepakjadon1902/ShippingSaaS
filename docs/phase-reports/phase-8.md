# Phase 8 report · Courier integrations and shipment booking

19 November 2026

## Provider verification

The workspace had no authorized courier account credentials, partner contracts or sandbox access for the eight catalogued providers. The deployed registry consequently has no provider-specific adapters enabled. Local tests inject deterministic adapters for this release. No provider was verified by an authenticated sandbox call and no real booking, AWB, pickup or cancellation was issued.

The matrix describes public evidence. **D** means a documented provider API or callback. **C** means commercial or product evidence where the API contract still needs confirmation. **?** means the capability contract was not established. **—** means it is excluded from the initial integration policy. Every row is unverified for this project.

| Provider and official references | Account or sandbox dependency | Serviceability | Rates | Book | Pickup | Cancel | Labels | Track | Webhooks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Delhivery B2C. [API catalog](https://one.delhivery.com/developer-portal/documents/b2c/) · [Integration FAQ](https://one.delhivery.com/developer-portal/document/b2c/detail/faq) | Delhivery One business account, business-development contact, staging token and approved pickup location. Staging is documented. | D | D, estimated | D | D | D | D | D | D, enrollment |
| DTDC. [Enterprise logistics](https://www.dtdc.com/b2b-enterprise/) | Enterprise API contract and authorized credentials. Sandbox availability requires confirmation. | ? | C | C | ? | ? | ? | C | ? |
| Shree Maruti. [InnoFulfill](https://shreemaruti.com/innofulfill/) | Confirm intended InnoFulfill account and product. Obtain specification, credentials and sandbox access from the provider. | ? | ? | C | ? | ? | ? | C | ? |
| Ekart. [Integration FAQs](https://www.ekartlogistics.in/faq) | Ekart shares documentation during onboarding. Contract, credential method and sandbox access require confirmation. | C | ? | C | C | ? | ? | C | ? |
| Shadowfax Forward. [API reference](https://developer.shadowfax.in/docs/api-reference) · [Authentication](https://developer.shadowfax.in/docs/reference/authentication) · [Test data](https://developer.shadowfax.in/docs/reference/test-data) · [Callbacks](https://developer.shadowfax.in/docs/forward-logistics/callbacks) | Partner token or OAuth credentials for the forward product. Staging is documented. Reverse and hyperlocal are distinct contracts. | D | ? for forward | D | C, forward pickup lifecycle | D | D | D | D, registered endpoint |
| Blue Dart. [Business integrations](https://api.bluedart.com/business-integrations) | Registered account. Confirm the specific shipping product, developer credentials and available test environment. | ? | ? | C | ? | ? | C | D | ? |
| India Post. [Contractual parcel](https://www.indiapost.gov.in/mailproducts/premiumservices/businessparcel) · [Bulk Speed Post FAQs](https://www.indiapost.gov.in/speedpost/faqs) | Signed business agreement and product-specific integration contact. Obtain technical contract, credentials and sandbox availability. | ? | C, tariffs | C | C | ? | ? | C | ? |
| TrackCourier.io. [API documentation](https://api.trackcourier.io/docs) | Confirm the intended vendor and courier coverage, API key and test entitlement. Phase 8 applies the initial tracking-only policy. | — | — | — | — | — | — | D | — |

## Adapter and credential boundary

`ProviderRegistry` selects by catalog code and deployment environment. Separate interfaces cover serviceability, rates, booking, pickup, cancellation, labels, tracking and webhook verification. Each adapter registers an environment and contract version, declares its supported operations, validates its credential structure and receives an abort signal and durable operation reference. A timeout of seven seconds bounds each external call in the production configuration. The core accepts only normalized fields and error categories. Future registered adapters must map documented provider contracts, use code-owned HTTPS endpoints and validate provider-specific response semantics. Label retrieval, tracking and webhook ingestion have interface definitions only.

The server resolves the selected tenant and operational subscription eligibility through existing authorization. It checks assignment, provider status, verified capability, adapter version, environment and credential on each applicable operation. Production uses the live scope. Staging and local development use the sandbox scope. No environment fallback is used. Updates to an assignment, access grant or order invalidate queued work before dispatch.

Courier configuration uses `platform.couriers.manage`. Credentials are encrypted by AES-256-GCM with a unique random 96-bit nonce and a versioned envelope. Associated data binds the credential ID to its tenant, provider and environment. The vault accepts the current key and an optional previous key for a controlled rotation. Active credentials use one slot per tenant, provider and environment. Rotation retires the previous slot and seals the new value. Deactivation clears the active slot. Retired credentials remain encrypted for historical links. Pickup, cancellation and reconciliation are held for operator review when the original active credential is no longer available. The API exposes configuration metadata only, and audit events retain actor, action, provider and reference IDs.

The optional backend environment names are `COURIER_ENCRYPTION_KEY_ID`, `COURIER_ENCRYPTION_KEY`, `COURIER_PREVIOUS_KEY_ID` and `COURIER_PREVIOUS_KEY`. Put the same active vault version in API and cron environments. Keys must be independent of application secrets. Missing keys prevent courier use and incomplete key settings fail startup.

## Serviceability, quotes and booking

The existing order supplies delivery PIN, positive package weight and dimensions, package count, payment mode, COD, declared value and recipient snapshot. The assigned credential supplies the registered pickup PIN. Initial booking is domestic India and INR. Only confirmed or ready orders qualify. Enter package dimensions while editing the draft so the confirmed order can qualify. A courier rate records its actual provider, service, assumptions, order revision, adapter version, estimated flag, retrieval time and expiry. It uses the earlier of provider expiry and the application's 15-minute booking window. The browser compares returned prices and indicates which expiry applies. Adapters may require an eligible quote and a fresh serviceability result. Changed order revisions, rotated credentials and expired quotes block dispatch.

1. A tenant-locked transaction records the booking, pickup or cancellation attempt and queues a job. UUID idempotency keys identify equivalent submissions. Another open attempt for the same order or shipment is blocked.
2. A lease holder persists `DISPATCHING` before the provider mutation. The worker checks the merchant's current entitlement and the operation's scoped configuration. The operation UUID is the stable provider reference for adapter mapping.
3. Only a validated confirmed booking response with a reference and AWB creates the shipment and item records. It commits the attempt result, shipment, order connection and audit together. AWBs are unique per provider and environment. A uniqueness collision stays uncertain for investigation.
4. A timeout, ambiguous response or missing booking identifier holds the attempt for reconciliation. Reclaiming a dispatched job can only perform a provider-supported lookup. It does not send the mutation again. A lookup can resolve a booking only with authoritative evidence. With unavailable lookup, incompatible credentials or a conflicting AWB, the operator can review the provider account. The admin UI can queue reconciliation and provides no manual success override.

Pickup reservations require a booked shipment, a supported capability and a valid future collection window. A confirmed pickup reference represents a confirmed pickup request. Cancellation keeps the original booking and AWB and changes shipment state only on confirmed provider cancellation. The active-order slot releases at that point. An active shipment or uncertain booking prevents Phase 7 order cancellation.

## Data, API and background work

The [additive migration](../../backend/prisma/migrations/20261119090000_courier_shipments/migration.sql) adds shipments, shipment items, quotes, encrypted credentials, courier operations and operation events. Booking, pickup and cancellation use typed operation rows with their own input, state, provider evidence and history. Tenant-aware foreign keys bind orders, credentials, quotations and shipments. The migration adds readiness marker 7 and job kinds for courier operations, quote expiry and health. The existing finite MariaDB worker claims the jobs and uses its established 60-second lease, backoff and dead-letter behavior. Supported lookup is due after one minute, subject to cron cadence, and may repeat for up to 24 hours. Retained quote records are marked expired. Hourly health probes require an active assignment and an adapter with a documented safe probe. See the [API endpoint table](../api-documentation.md#phase-8-courier-and-shipment-endpoints).

The client portal has ready orders, serviceability, rate comparison, booking, shipment details, pickup, cancellation and operation history. The platform portal lists provider documentation, capability and adapter status, assignment credentials and health, and booking, pickup and cancellation outcomes. The monitoring view shows safe error categories, request correlation and dead-letter status.

## Verification

The additive migration applied to the local development and test databases on MariaDB 11.8.9. Prisma 7.10.1 generated the client and validated the schema. Seven migrations were recorded, and both schema diffs showed no drift. The shared compiled job entry completed a local test invocation.

Both production builds, TypeScript checks and ESLint passed. Vite emitted the existing Zod comment-annotation warnings.

| Automated suite | Result |
| --- | --- |
| Backend foundation | 10 passed |
| MariaDB foundation | 1 passed |
| Authentication | 11 passed |
| Tenancy and platform roles | 8 passed |
| Onboarding | 6 passed |
| Billing against MariaDB | 12 passed |
| Orders and imports against MariaDB | 8 passed |
| Shipments against MariaDB | 8 passed, including 7 nested cases |
| Frontend API client | 5 passed |
| Chrome end to end | 17 passed, 0 skipped |

The shipment suite checked assignment and capability restrictions, ineligible subscriptions, package validation, secret redaction and tamper detection, quote provenance and expiry, concurrent idempotency, conditionally confirmed shipment writes, cross-tenant access, simulated lease loss, duplicate AWB handling, provider isolation, pickup, cancellation and actor audit. The vault and adapter tests used synthetic input. The frontend bundle scan found no backend credential names or synthetic courier secrets.

The Chrome suite used the built frontend, working Express routes, MariaDB and the isolated adapter fixture. It covered delivery checks, rate comparison, confirmed shipment booking, pickup and cancellation, uncertain outcomes, operation history, administrator monitoring and credential status, and provider and tenant access denials. All 16 Phase 1–7 browser regressions passed.

## Remaining release work

Enablement still requires an approved provider environment, credentials, account-specific capability evidence, documented reconciliation and successful verification. Use a provider-issued warehouse or approved contract configuration when registering the pickup PIN. Hosted API, encryption key setup, HTTPS egress allowlists and scheduled reconciliation still require authorized Hostinger staging verification. Phase 9 requires explicit approval.
