# Phase 5 report · Business approval and courier service assignment

18 November 2026

## Business lifecycle

The implemented path is `REGISTERED → EMAIL_VERIFICATION → PENDING_APPROVAL → ADMIN_APPROVED → PLAN_ASSIGNED → SERVICES_ASSIGNED → PAYMENT_PENDING`. The first submission checks the existing email verification timestamp and records the checkpoint. Verification alone leaves the business pending. Rejection and requests for more information preserve the reviewer message and separate application versions. Both outcomes allow resubmission, and requested information requires an owner response. Review submissions include the expected revision. Verified operational activation remains a Phase 6 dependency.

Tenant status is separate from application status. An existing active business can be suspended and reactivated through the authorized lifecycle route. Pending businesses cannot be activated through that route. Pre-Phase-5 active and suspended records are preserved. Older pending tenants can submit an application without data conversion.

## Admin and owner experience

- `/admin/businesses` supports name search, business status filtering, pagination and privileged details. Support administrators retain summary access.
- `/admin/approvals` supports an application search and status filter, full submission details, approve/reject/request-information actions, prior submission versions and administrator history.
- `/admin/plans` and `/admin/couriers` create and edit catalog configuration. `/admin/assignments` opens business assignment records and the payment-pending handoff.
- `/app/onboarding` shows the active business's application, verified email, review message, submission/resubmission form, assigned plan and services, status history and next action.

## Plans and courier assignments

The migration seeds Basic, Growth and Business as internal proposals. Business uses five slots within the proposed four-to-five range. Amounts and limits live in MariaDB and can be changed through admin configuration. Price proposals remain unpublished. Assignment snapshots the name and limit, and changing an assigned plan revalidates active assignments against the selected limit.

Eight named providers are initialized disabled and have no verified capabilities. Enabled catalog providers may be allocated as onboarding assignments. Activation and deactivation keep the unique tenant/provider record and retain audit history. Active assignments consume the configured slot limit. Only an existing verified capability can be enabled through the API. TrackCourier's initial policy allows tracking only. Provider credentials, integrations, booking results, payments, and paid subscriptions are outside this release.

## Database and APIs

The [additive migration](../../backend/prisma/migrations/20261118180000_onboarding/migration.sql) adds seven tables for business applications, submission versions, onboarding plans, providers, capabilities, tenant assignments and idempotency commands. It adds the actor role column to platform audit events and readiness marker 4. Tenant and provider keys, foreign keys, status indexes and bounded pagination support the workflow. See the [endpoint table](../api-documentation.md) and [transition and permission rules](../onboarding.md).

## Audit and security

Tenant rows serialize reviews, plans, courier allocation and handoff. A duplicate command key with the same validated input returns the recorded success. Conflicting reuse and stale reviews return 409. Independent-review checks cover the registered owner, current owner and latest submitter, including those who also hold a platform grant.

Existing tenant and platform audit tables receive events in the mutation transaction. Platform events capture the server-derived actor and role, action, subject business, previous and new state where applicable, timestamp, and request ID. Review messages are stored in private submission records. Audit metadata excludes credentials and reviewer free text. Owner history excludes administrator identity.

## Verification

Frontend and backend production builds, TypeScript checks and ESLint passed. Prisma 7 Client generation and schema validation passed. MariaDB 11.8.9 applied the migration to the local test and development schemas. `prisma migrate status` reported an up-to-date schema, and `prisma migrate diff --exit-code` found no schema differences. The development migration check used a separate local shadow schema.

| Automated suite | Result |
| --- | --- |
| Backend foundation (`test`) | 10 passed |
| Database foundation (`test:db`) | 1 passed |
| Authentication (`test:auth`) | 11 passed |
| Tenancy (`test:tenancy`) | 8 passed |
| Onboarding (`test:onboarding`) | 6 passed, including 5 nested cases |
| Frontend unit and API client (`test`) | 5 passed |
| Chrome end to end (`test:browser`) | 12 passed, 0 skipped |

The onboarding suite covered verified and unverified owners, independent review, role and cross-tenant denial, reason and revision checks, resubmission history, duplicate and concurrent commands, plan limits, provider eligibility, the payment handoff and server-derived audit records. An invalid provider payload containing a synthetic credential value was rejected. Automated checks searched captured logs and the built frontend bundles for backend-only test values and found no matches.

Chrome exercised the built React frontend, Express and local MariaDB together. The test used separate owner, support and super-administrator sessions to check direct URL and API denials, review, rejection, resubmission, approval, plan and courier assignment, and the owner's payment-pending status.

## Remaining work

Commercial approval of plan prices, live provider access and capability verification, and authorized Hostinger staging and production verification remain pending. Billing and verified payment activation await explicit Phase 6 approval.

The plan and courier selectors currently display up to 100 catalog rows per selector. The admin catalog lists and onboarding audit history are paginated. `PAYMENT_PENDING` locks the application configuration for the payment handoff.
