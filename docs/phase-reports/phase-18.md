# Phase 18 - Advanced Team and Permission Management

Status: complete for local development only. No Hostinger account, production database, real customer account, real invitation email, or Phase 19 work was used.

## Initial gap analysis

The Phase 3 tenancy model already provided users with multiple business memberships, business switching, tenant roles, platform roles, invitation tokens, owner protection and basic server-side permission checks. The Phase 17 notification layer already provided durable notification events and delivery boundaries.

The remaining gaps were:

- Permission identifiers existed as code arrays but had no human-readable registry or complete consistency test.
- Merchant users could not review membership and invitation history from the team workspace.
- Invitation acceptance was not idempotent after the first successful acceptance.
- Owner self-demotion, self-suspension and self-removal needed an explicit server-side guard.
- Membership-change reasons and change classifications were not consistently recorded.
- Platform staff had tenant approval and operational views, but no bounded platform user, membership, invitation or access-history workspace.
- Platform role management needed a separate, SUPER_ADMIN-only operation with self-change protection.

Phase 18 extends those boundaries without replacing the Phase 3 membership model, introducing custom roles, or moving authorization into the browser.

## Role audit and final permission matrix

Tenant roles remain `OWNER`, `MANAGER`, `OPERATOR` and `VIEWER`. Platform roles remain `SUPER_ADMIN` and `SUPPORT_ADMIN`.

| Role | Effective permission groups |
| --- | --- |
| VIEWER | `tenant.read`, `members.read`; read-only orders, shipments, tracking, labels, courier setup, reports and notifications |
| OPERATOR | VIEWER plus order create/update, shipment create/update/book/cancel, label generate/print |
| MANAGER | OPERATOR plus business/settings management, member invite/update/remove, eligible order delete/export, report export, courier management, financial import/manage/export, `financial.read`, and `audit.read` |
| OWNER | MANAGER plus business archive, onboarding read/submit, and billing read/manage |
| SUPPORT_ADMIN | Platform client read, financial read and communications read. It cannot manage platform roles, clients, subscriptions, couriers, settings, financial postings or communications. |
| SUPER_ADMIN | All platform permissions, including the separate `platform.roles.manage` permission. |

The registry in `backend/src/modules/tenancy/permissions.ts` gives every tenant permission a label, description and category. It is deny-by-default, is evaluated from the active server-side membership, and is covered by a dedicated consistency test. Financial settlement reads and adjustments remain separate (`financial.read` versus `financial.manage`). There is no tenant permission that grants a platform role.

Pending or unpaid business access is deliberately reduced to the existing onboarding/membership/billing-safe subset. Suspended or removed memberships have no effective permissions. Role ceilings are explicit: owners may assign all tenant roles; managers may assign only `OPERATOR` and `VIEWER`; operators and viewers cannot assign roles.

## Membership lifecycle and safeguards

Membership writes use a transaction that locks the tenant and actor membership context before checking the role ceiling and target state. Changes record actor, target, previous state, new state, action classification, reason when supplied, timestamp and request correlation ID in `TenantAuditEvent`.

The last active owner cannot be removed, suspended or demoted. An active owner cannot change their own role or status through the member endpoints, and owner removal is subject to the same guard. A handoff can be modelled by another authorized owner changing the target owner; a separate owner-transfer workflow is intentionally not invented in this phase. Concurrent owner changes are tested and do not leave the business ownerless. Cross-tenant targets are resolved inside the selected tenant transaction and cannot be changed through an ID from another business.

The team workspace now shows role explanations, current access state, pending invitations, empty/loading/error states and bounded membership history. It hides owner self-actions in the UI, while the backend remains authoritative and returns a structured 409/403 response for crafted requests.

## Invitation lifecycle

Invitation tokens are generated with cryptographic randomness and only their hash is persisted. Tenant/email uniqueness, issuer membership, role ceilings, expiry, tenant status, intended email and verified account identity are checked on acceptance. Resending rotates the stored hash and expiry and is audited separately from first issue. Revocation is an explicit state transition; an expired or revoked invitation cannot grant access.

Acceptance now accepts a repeated request safely when the invitation is already accepted and the same active membership/role exists. Concurrent acceptance converges on one membership and returns the same tenant context. A mismatched account, role, tenant or state is rejected. A successful acceptance emits a Phase 17 `TEAM_INVITATION_ACCEPTED` event to the inviter, preserving the durable notification boundary. Unregistered-address delivery remains manual-link based; no real email provider was called.

## Session and authorization consistency

The server re-resolves the selected tenant membership and effective permissions from MariaDB for protected requests. Active-session checks run on writes, and inactive membership clears the selected tenant without invalidating unrelated business memberships. Suspension, removal, role changes and paid-access changes therefore take effect on the next authorization check rather than waiting for a browser cache or token refresh. Platform role checks also read the grant from the database on each request; a platform role change is not trusted from client state. Session cookies, CSRF and strict CORS remain the existing foundation controls.

## Platform access oversight

The platform router now provides bounded, permissioned views for:

- `GET /platform/users` - searchable platform users and active memberships.
- `GET /platform/users/:userId/memberships` - one user's complete membership/status view.
- `GET /platform/invitations` - invitation status, tenant and issuer metadata without secrets.
- `GET /platform/access-audit` - tenant membership/invitation history for authorized support visibility.
- `PATCH /platform/users/:userId/platform-role` - SUPER_ADMIN-only grant/revoke, with verified-user and self-change safeguards.

Platform role grants and revocations are recorded in the existing platform audit stream. Passwords, session tokens, raw invitation tokens and decrypted courier credentials are never returned.

The platform portal adds `/admin/access`. SUPER_ADMIN sees role controls; SUPPORT_ADMIN can inspect users and access records but receives no role-management control and is rejected server-side if it attempts the mutation.

## Audit coverage

Tenant audit records now cover invitation issue/resend, invitation acceptance, member role changes, suspension/reactivation, removal and reasons where supplied. Records include actor, target, tenant, previous/new state, action, time and request ID. Ordinary tenant members cannot edit or delete this history. Platform role grants/revocations use the platform audit stream. No permission or audit configuration is client-authoritative.

## Files added or changed for Phase 18

Backend:

- `backend/src/modules/tenancy/permissions.ts`
- `backend/src/modules/tenancy/team.ts`
- `backend/src/modules/tenancy/scope.ts`
- `backend/src/modules/tenancy/router.ts`
- `backend/src/modules/tenancy/platform.ts`
- `backend/tests/permissions.test.ts`
- `backend/tests/tenancy.integration.ts`

Frontend:

- `frontend/src/services/tenant-api.ts`
- `frontend/src/services/platform-access-api.ts`
- `frontend/src/pages/business/Team.tsx`
- `frontend/src/pages/portal/PlatformAccess.tsx`
- `frontend/src/pages/portal/AdminPortal.tsx`
- `frontend/src/pages/portal/navigation.ts`
- `frontend/tests/portals.spec.ts`

Documentation:

- `docs/phase-reports/phase-18.md`
- `docs/MASTER-DEVELOPMENT-ROADMAP.md`

No Prisma schema or migration was added in Phase 18; existing membership, invitation, audit and platform-grant tables were sufficient.

## Verification evidence

Environment:

- MariaDB: `11.8.9-MariaDB`, local loopback service on port 43306.
- Prisma Client: 7.10.1, with `@prisma/adapter-mariadb` and datasource provider `mysql`.
- Hostinger credentials and production access: not available and not attempted.

Build, static and dependency checks:

- Backend production build: passed.
- Frontend production build: passed with a temporary non-secret HTTPS API-origin variable; no environment file was changed. Vite emitted only the existing Zod Rollup annotation warnings.
- Backend and frontend TypeScript checks: passed.
- Backend and frontend lint: passed.
- Backend production dependency audit: 0 vulnerabilities.
- Frontend production dependency audit: 0 vulnerabilities.
- Prisma validation and client generation: passed.

Database and migration checks:

- `prisma migrate status` reports all 13 existing migrations up to date on both isolated `shipping_phase15_test` and `shipping_phase16_full_test` databases.
- Database integration: 1/1 passed, including MariaDB transaction rollback and real foreign-key enforcement.
- Read-only schema-to-database drift comparison reports the same historical differences on both databases (JSON/text representation changes and indexes present in the current schema but absent from older migration SQL). This predates Phase 18; no Phase 18 migration was added to mask it. A dedicated migration-baseline cleanup remains a future hardening item.

Automated tests:

- Backend unit suite: 59/59 passed, including the Phase 18 permission registry test.
- Backend integration suites: 104/104 passed: database 1, auth 11, tenancy 8, onboarding 6, billing 12, orders 8, shipments 12, tracking 7, labels 6, readiness 2, dashboard 7, financial 16 and notifications 8.
- Frontend unit/component suite: 8/8 passed.
- Focused Chromium platform access workflow: 1/1 passed. It verified SUPER_ADMIN access controls and SUPPORT_ADMIN visibility without role controls against the running local Express/MariaDB stack.

The tenancy integration checks specifically cover invitation idempotency/concurrency, expiry and role restrictions, owner self-change rejection, last-owner/concurrent ownership protection, tenant isolation, platform-user and membership views, and SUPPORT_ADMIN role-management denial.

## Remaining limitations and blockers

- Production/Hostinger connectivity, staging, DNS, certificates, HTTPS deployment and production credentials remain unverified by design.
- No real invitation or notification email was sent. Unregistered invitations still require the existing manual/auth flow until an approved provider policy is supplied.
- There is no separate ownership-transfer wizard; owner self-change is blocked and a controlled handoff requires another owner.
- Custom roles are not implemented; the four-role model remains the smallest maintainable model supported by current workflows.
- Historical schema drift (reported above) needs a separately approved migration-baseline cleanup before claiming a zero-drift production schema.
- Broader audit retention, key rotation and cross-domain authorization hardening remain roadmap work; Phase 19 was not started.

