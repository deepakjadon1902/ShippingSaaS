# Database design and logical ERD

The diagrams show the broader project relations. Phase 1 added `schema_baselines`, Phase 2 added identity and session tables, and Phase 3 adds tenant profiles, memberships, invitations, platform grants and audit events. The minimal profile lives on `Tenant` for this phase. A session's nullable business reference and an invitation's tenant-qualified issuer foreign key use real MariaDB constraints. See the [tenant schema notes](tenancy.md) and [environment and migration guide](deployment.md).

## Identity, tenancy and billing

```mermaid
erDiagram
  USER ||--o{ USER_SESSION : opens
  USER ||--o{ PLATFORM_ROLE_GRANT : holds
  USER ||--o{ USER_IDENTITY : links
  USER ||--o{ AUTH_TOKEN : receives
  USER ||--o{ TENANT_MEMBERSHIP : joins
  TENANT ||--|{ TENANT_MEMBERSHIP : includes
  TENANT ||--|| BUSINESS_PROFILE : describes
  TENANT ||--o{ TENANT_INVITE : offers
  TENANT ||--o{ REGISTRATION_DECISION : accrues
  USER o|--o{ REGISTRATION_DECISION : records
  SUBSCRIPTION_PLAN |o--o{ BUSINESS_PROFILE : requested
  TENANT ||--o{ REQUESTED_COURIER : requests
  COURIER_PROVIDER ||--o{ REQUESTED_COURIER : requested
  TENANT ||--o{ SENDER_PROFILE : owns
  TENANT ||--o{ SUBSCRIPTION : subscribes
  SUBSCRIPTION_PLAN ||--|{ PLAN_VERSION : publishes
  PLAN_VERSION ||--o{ SUBSCRIPTION : governs
  SUBSCRIPTION ||--o{ BILLING_PERIOD : covers
  BILLING_PERIOD ||--o{ PAYMENT : receives
  PAYMENT ||--o{ PAYMENT_EVENT : records
  BILLING_PERIOD ||--o| INVOICE : produces
```

- `User` has a unique normalized email, a nullable password hash for OAuth accounts and a verified-at timestamp. `UserIdentity` uses a unique provider and subject pair. `UserSession` has a unique token digest, expiry, revocation and nullable last-selected tenant. `AuthToken` stores purpose, digest, expiry and consumption time. A platform grant is separate from tenant roles.
- `TenantMembership` is unique on `(tenantId, userId)`. Store role, state, and timestamps, with an index on `(userId, state, tenantId)`. `TenantInvite` holds a unique token digest, intended email/role and expiry. `RegistrationDecision` records transition, actor and sanitized reason. `BusinessProfile` stores legal and contact fields plus requested plan. `RequestedCourier` is unique by tenant and provider. `SenderProfile` belongs to a tenant and may reference provider pickup mappings by credential and warehouse ID.
- A published `PlanVersion` stores price, currency, period, service and shipment limits, features and trial policy. Availability is configurable and billing snapshots remain stable. `Tenant` holds the current subscription pointer, scoped by composite foreign key. `BillingPeriod` is unique by subscription and period start. `Payment` stores expected amount, intent key, external order and payment references, and a tenant-scoped billing period. Payment reference uniqueness includes gateway/environment where applicable. Match a captured payment to one tenant, period and currency. Enforce one issued subscription invoice per period, with an independent unique invoice number and immutable billed values. Refund and correction history is append-only.

## Shipping, providers and imports

```mermaid
erDiagram
  TENANT ||--o{ ORDER : owns
  ORDER ||--|{ ORDER_ITEM : contains
  ORDER ||--o{ SHIPMENT : splits
  SENDER_PROFILE o|--o{ SHIPMENT : originates
  SHIPMENT ||--|{ SHIPMENT_ITEM : contains
  ORDER_ITEM ||--o{ SHIPMENT_ITEM : allocated
  SHIPMENT ||--o{ SHIPMENT_TRANSITION : records
  SHIPMENT ||--o{ TRACKING_EVENT : records
  COURIER_PROVIDER ||--o{ TRACKING_EVENT : supplies
  COURIER_PROVIDER ||--o{ PROVIDER_CAPABILITY : documents
  COURIER_PROVIDER ||--o{ PROVIDER_CREDENTIAL : authorizes
  TENANT o|--o{ PROVIDER_CREDENTIAL : optionally_owns
  TENANT ||--o{ TENANT_COURIER_ASSIGNMENT : receives
  COURIER_PROVIDER ||--o{ TENANT_COURIER_ASSIGNMENT : offers
  PROVIDER_CREDENTIAL ||--o{ TENANT_COURIER_ASSIGNMENT : enables
  TENANT_COURIER_ASSIGNMENT o|--o{ SHIPMENT : fulfills
  TENANT_COURIER_ASSIGNMENT ||--o{ RATE_QUOTE : estimates
  SHIPMENT ||--o{ RATE_QUOTE : requests
  SHIPMENT ||--o{ BOOKING_ATTEMPT : submits
  RATE_QUOTE o|--o{ BOOKING_ATTEMPT : selected
  BOOKING_ATTEMPT ||--o{ PICKUP_REQUEST : schedules
  SHIPMENT ||--o{ SHIPPING_LABEL : identifies
  SHIPPING_LABEL ||--o{ LABEL_PRINT_EVENT : records
  PRIVATE_FILE o|--o{ SHIPPING_LABEL : stores
  TENANT ||--o{ IMPORT_JOB : owns
  PRIVATE_FILE ||--o{ IMPORT_JOB : sources
  IMPORT_JOB ||--o{ IMPORT_ROW : contains
  ORDER o|--o{ IMPORT_ROW : imported_as
```

- `Order` is unique by tenant and normalized reference. Store line quantities and per-line values in `OrderItem`. Use shipment, order and order-item composite scope to ensure an allocated line belongs to the shipment's order. Use ordered histories for lifecycle records. Shipments store exact reference values and separate nullable `pickedUpAt`, `deliveredAt`, `estimatedDeliveryAt`, `estimatedDeliveryDate` for date-only data, and `lastTrackingSyncAt`.
- `ProviderCapability` scopes capability by provider, service, environment and contract where applicable. Store credential ownership, environment, provider account identity, encryption envelope and version. A platform credential may serve properly assigned tenants. A tenant credential may serve its owner only. Validate provider/service/credential ownership as a transaction invariant and treat credential owner/provider/environment as immutable. Preserve historical assignment and credential identity references through credential rotation.
- Booking attempts use a unique tenant operation key plus a request fingerprint. Reserve the active attempt under a shipment-row lock. Store provider response evidence, accepted order reference and AWB with uniqueness over the documented provider/account namespace. A known waybill scoped to the correct provider/account maps to one shipment. Keep tracking source provider separate from shipping carrier. Tracking event keys use documented source event identity where available, plus a shipment-scoped normalized fingerprint where IDs are absent. Persist source, normalized status, nullable event time, received time, location and sanitized evidence reference.
- Import rows are unique by tenant, job and row number. The write and per-row success update share a transaction. Quoted and confirmed shipping amounts use distinct columns. A label snapshot, content provenance and print options identify a reproducible render. Print events separately record download, preview and print-dialog intent.

## Operations

```mermaid
erDiagram
  TENANT ||--o{ PRIVATE_FILE : owns
  TENANT ||--o{ NOTIFICATION : scopes
  TENANT_MEMBERSHIP ||--o{ NOTIFICATION : receives
  TENANT o|--o{ AUDIT_LOG : scopes
  USER o|--o{ AUDIT_LOG : acts
  TENANT ||--o{ SUPPORT_TICKET : opens
  SUPPORT_TICKET ||--o{ SUPPORT_MESSAGE : contains
  USER ||--o{ SUPPORT_MESSAGE : writes
  TENANT o|--o{ WEBHOOK_EVENT : resolved_for
  PROVIDER_CREDENTIAL o|--o{ WEBHOOK_EVENT : receives
  WEBHOOK_EVENT o|--o{ BACKGROUND_JOB : schedules
  TENANT o|--o{ BACKGROUND_JOB : scopes
  BACKGROUND_JOB ||--o{ JOB_ATTEMPT : records
  SCHEDULE_LEASE ||--o{ SCHEDULE_RUN : guards
```

Use a unique ingress scope and provider event ID or documented canonical digest for webhooks. Shared provider events resolve tenant only from verified internal mappings. Job rows include type, payload reference, status, priority, attempts and limit, scheduled time, lease version/token/expiry, sanitized error, timestamps and unique deduplication key. Separate attempt and run records preserve execution history.

## SQL and retention conventions

- Tenant-owned tables carry a non-null `tenantId`. Each tenant-owned parent used by another tenant-owned row has an explicit unique `(tenantId, id)`. Children carry composite foreign keys wherever the related parent is tenant-owned. Optional tenant attribution is reserved for declared platform-capable records such as operational logs and webhook ingress. Use restrictive deletes for active business and financial links.
- Use `DECIMAL(14,2)` for INR values and currency codes where a boundary may be multi-currency. Use exact decimals in services and integer minor units at gateway boundaries. Store dimensions in integer millimetres and weight in grams. Use UTC `DATETIME(3)` for instants, connection UTC configuration and UTC serialization. Handle local dates and unknown provider times separately. Use `utf8mb4` with an explicitly verified collation.
- Index hot queries by scope and use stable sort tie-breakers. Examples include shipments `(tenantId, status, createdAt, id)`, `(tenantId, deliveredAt, id)`, tracking `(tenantId, shipmentId, occurredAt, id)`, payment `(tenantId, createdAt, id)`, and job indexes for due work and expired leases. Use parameterized SQL for custom aggregates and check query plans during Phase 12.
- Tenant expiry keeps business data. Proposed launch defaults for approval are 30 days for source import files, failed-row payloads and optional raw provider bodies, and 90 days for routine job attempts. Security audits, invoices, billing evidence and deletion requests follow the approved retention policy and legal hold rules. Purge jobs are bounded and auditable. Preserve minimal event deduplication metadata for the applicable replay/reconciliation window. Document the retention interaction with backup expiration.
