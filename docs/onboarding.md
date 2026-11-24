# Business onboarding and service assignment

Phase 5 uses the existing account, tenant, membership, session and platform grants. The application records onboarding progress separately from the operational tenant status. A verified owner can create a pending business and submit its application. A platform reviewer manages the application through the admin portal, and the owner follows progress through `/app/onboarding`.

## Transition rules

| From | To | Required action |
| --- | --- | --- |
| Tenant creation | `REGISTERED` | The existing verified-owner flow creates the tenant, membership and draft application together. |
| `REGISTERED` | `EMAIL_VERIFICATION` | First submission checks the owner's existing email verification timestamp. |
| `EMAIL_VERIFICATION` | `PENDING_APPROVAL` | A validated application creates a versioned submission. The email checkpoint and first submission share a transaction. |
| `PENDING_APPROVAL` | `ADMIN_APPROVED`, `REJECTED`, `INFORMATION_REQUESTED` | An independent platform administrator reviews the exact submitted revision. Rejection and information requests require a message. |
| `REJECTED` or `INFORMATION_REQUESTED` | `PENDING_APPROVAL` | The owner submits a new revision. An information request requires a response. |
| `ADMIN_APPROVED` | `PLAN_ASSIGNED` | An administrator assigns an enabled onboarding plan and records its name and service limit. |
| `PLAN_ASSIGNED` | `SERVICES_ASSIGNED` | An administrator makes the first eligible active assignment. Deactivating the last assignment returns to plan assigned. |
| `SERVICES_ASSIGNED` | `PAYMENT_PENDING` | An administrator confirms the enabled plan and active, eligible providers. |
| `PAYMENT_PENDING` | `ACTIVE` | The Phase 6 worker verifies the provider's captured payment for the assigned plan and activates the business and subscription in one transaction. [Billing lifecycle](phase-reports/phase-6.md) |

The Phase 3 status endpoint permits suspension and reactivation of already active or suspended businesses. It rejects direct activation of pending businesses, including payment-pending ones. Existing active and suspended records are retained. Earlier pending businesses can submit an application without a data rewrite. An archived tenant cannot advance onboarding.

These operations lock the tenant row and recheck permission and session in the write transaction. Send an `Idempotency-Key` UUID on application commands. Replays with the same actor, action, validated payload and target return the same successful acknowledgement. A reused key with different input receives 409. A stale review revision or a conflicting stage also receives 409. Failed commands leave no replay record. The registered owner, current owner and submitter cannot administer their own application, even with a platform grant.

## Plan and provider configuration

- Plans are internal onboarding records with stable codes, names, descriptions, proposed monthly INR metadata, service limits and availability. The migration loads Basic ₹599 and two slots, Growth ₹699 and three slots, and Business ₹899 and five slots. The Business proposal uses the upper end of the supplied four-to-five range. Public pricing remains unpublished. Phase 6 stores separately approved checkout amounts on the same plan records.
- Plan assignment snapshots the current name and service limit. Later catalog edits do not silently change existing capacity. Reassigning a plan rechecks existing active assignments against its current limit. The payment handoff requires at least one active eligible provider and rechecks plan and provider availability. Assignments are locked for the handoff.
- The provider catalog starts with Delhivery, DTDC, Shree Maruti, Ekart, Shadowfax, Blue Dart, India Post and TrackCourier. Catalog entries start disabled. When an administrator enables an eligible provider for onboarding, it can be assigned within the plan limit. A deactivated assignment keeps its identity and can be reactivated within the same cap. Disabled providers remain in historical assignments.
- Provider verification is separate from assignment. The catalog recognizes tracking, serviceability, rates, booking, pickup, cancellation, label retrieval and webhooks. The API can enable an existing verified capability only. Phase 5 creates no verification evidence or credentials and offers no verification-write endpoint. TrackCourier is restricted to tracking under the documented initial policy. An assignment does not grant operational access.

## Permissions and audit

The owner-facing API requires the active tenant and the `tenant.onboarding.*` permissions. Platform application review uses `platform.clients.manage`, plans and assignment use `platform.subscriptions.manage`, and providers and service assignment use `platform.couriers.manage`. Support administrators retain summary-only access through the existing business directory.

Transactions write application history and platform audit records with actor ID, platform role, business ID where applicable, action, state change, time, request ID and safe metadata. Reviewer messages live on the application and private submission snapshots. The owner view excludes platform identities and request IDs. Operational suspension/reactivation uses the existing audited path. Reallocations and configuration toggles preserve earlier audit events.
