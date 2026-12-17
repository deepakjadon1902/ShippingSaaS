# Courier adapters and onboarding

The [Phase 8 report](phase-reports/phase-8.md) records the shared shipment workflow. The [Phase 15 report](phase-reports/phase-15.md) records the current provider evidence, exact contract test coverage and activation blockers.

Public documentation survey on 18 November 2026. Listed capabilities describe public evidence. Account permissions, commercial terms, credentials and sandbox behavior still need verification. A capability is enabled only for the tested environment, contract, provider, service and credential scope.

| Provider | Public evidence | Required to enable |
| --- | --- | --- |
| Delhivery | B2C portal documents serviceability, estimated rates, manifestation, waybills, tracking, pickup, cancellation, official labels and webhook enrollment. [Delhivery B2C API](https://one.delhivery.com/developer-portal/documents/b2c/) | Delhivery One business account, staging token from the account contact, product and pickup warehouse setup, documented webhook authentication and test shipments. |
| DTDC | DTDC advertises API-based integration for enterprise customers. [DTDC enterprise services](https://www.dtdc.com/b2b-enterprise/) | Partner API contract, credential and staging access, service and warehouse mappings, tracking and AWB identity rules, and error/webhook behavior. |
| Shree Maruti | Shree Maruti advertises partner/API integration through the named InnoFulfill product. [Shree Maruti InnoFulfill](https://shreemaruti.com/innofulfill/) | Confirm the contracted product and legal account owner. Obtain official API spec, staging credentials and capability approvals. Verify any TrackCourier mapping independently. |
| Ekart | Official FAQ describes partner onboarding and sharing API documentation. [Ekart FAQ](https://www.ekartlogistics.in/faq) | Approved shipper agreement, onboarding documents, staging merchant credentials and product-specific capability tests. |
| Shadowfax | Developer portal documents forward placement, tracking, cancellation, serviceability and labels, and separate reverse and hyperlocal products. It documents staging and token/OAuth credentials. [Shadowfax capability reference](https://developer.shadowfax.in/docs/api-reference) · [Authentication](https://developer.shadowfax.in/docs/reference/authentication) · [Test data](https://developer.shadowfax.in/docs/reference/test-data) | Confirm forward service and credential type, obtain staging access, test supported carrier operations and map forward/return contracts independently. |
| Blue Dart | Official site describes business integrations and tracking products. [Blue Dart integrations](https://api.bluedart.com/business-integrations) | Confirm the product/API contract and developer access. Obtain test environment, account credentials and capability-specific documentation. |
| India Post | Public official manual refers to contractual bulk customer API integration. [India Post Parcel Sales Manual](https://www.indiapost.gov.in/VAS/Pages/Tenders/Parcel_Sales_Manual_27.09.2021.pdf) | Contract and technical contact for direct integration, official spec, sandbox and credentials. Verify supported services for any aggregator tracking. |
| TrackCourier | Public developer portal describes multi-courier tracking with API-key authentication and a courier list. [TrackCourier API docs](https://api.trackcourier.io/docs) | Confirm that TrackCourier.io is the intended vendor, then verify commercial use, coverage, limits, test entitlement and evidence/retention terms. Initial use is tracking only. |

## Normalized capability contracts

Each capability is independently implemented and can be absent. Every call has a server-resolved provider/service/environment credential context, request correlation ID, deadline and abort signal. Mutating capabilities accept an internal operation reference to map to provider idempotency only where supported.

| Interface | Input boundary | Normalized result |
| --- | --- | --- |
| `TrackingProvider` | Known AWB, carrier/provider context and optional cursor | Events with status, stable identity if available, optional location, event time or date precision, optional ETA and source metadata. |
| `ServiceabilityProvider` | Origin/destination PINs, service, package dimensions/weight and payment mode | Available, unavailable or unknown, with documented restrictions and service identifiers. |
| `RateProvider` | Validated shipment snapshot and service | Estimated decimal price, currency and optional taxes/surcharges, expiry and delivery estimate as actually returned. |
| `BookingProvider` | Frozen shipment and selected terms, provider-approved pickup location and operation reference | Accepted with verified provider reference and AWB if returned, definite rejection, or uncertain. Optional reconciliation looks up a verified merchant/provider reference. |
| `PickupProvider` | Verified booking references, registered location and requested collection window | Provider reference, state and any confirmed time window. |
| `CancellationProvider` | Verified booking/AWB and eligible reason | Confirmed cancellation, accepted pending outcome, definite rejection or uncertain. |
| `LabelProvider` | Verified booking/AWB and supported format | Official document reference or bounded authenticated file, provenance, media type and expiry where returned. |
| `WebhookProvider` | Raw request bytes, allowlisted headers and server-resolved environment/account route | Verified normalized events with provider identity, account context and deduplication key, or a rejected verification result. |

Normalize errors into unsupported, validation, authorization, unavailable, rate limited, timeout/unknown, rejected and invalid response, with retry timing where defensible. Validate provider responses before persistence, limit payloads and track which fields came from the provider. Save sanitized evidence by reference with restricted retention. Unknown or unsupported is visible to the caller.

## Provider acceptance workflow

1. Record the official documentation version and approved capabilities, supported parcel types, credentials, credential ownership, quotas and commercial conditions.
2. Obtain staging access. Verify account ownership, warehouse identifiers and data handling. Map status, error, time and idempotency semantics from verified requests and responses. Confirm whether timeouts can be reconciled by stable order reference.
3. Exercise synthetic staging shipments through actual supported paths. Cover errors, duplicate handling, backoff, expiry, partial responses, tracking deduplication and authenticated webhook replay. Store permission-safe fixtures and document a reconciliation path for ambiguous results.
4. Enable only approved and successfully tested capabilities on the correct production credential and tenant assignment. Record capability provenance and last verification time. Keep provider credentials encrypted at rest and audit activation and changes.

Direct authenticated webhooks and direct polling are preferred. Fall back to an approved tracking aggregator for covered carriers when necessary. The canonical carrier and source remain separate. Keep externally supplied tracking data scoped to a shipment reference that the tenant is authorized to monitor. Never infer carrier pickup, delivery time, ETA or official AWB from missing or ambiguous data.
