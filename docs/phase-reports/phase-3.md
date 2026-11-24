# Phase 3 report · Multi-tenancy and authorization

18 November 2026

## 1. Final tenant architecture

The existing React, Express, Prisma and MariaDB stack now supports multiple businesses per verified user. Business creation writes a pending tenant and its owner membership atomically. Active membership, selected business, tenant status and permission are checked server-side. Pending businesses can manage permitted profile and team settings. Platform lifecycle operations handle activation, suspension, reactivation and archival.

## 2. Database schema changes

Added `Tenant`, `TenantMembership`, `TenantInvitation`, `PlatformRoleGrant`, `TenantAuditEvent` and `PlatformAuditEvent`. A nullable foreign key on the existing session points to its selected business. The membership primary key is `(tenantId, userId)`. The issuer reference on an invitation uses the same composite key, which prevents an invitation from referencing an issuer from another business. Tenant and actor relations, status fields, timestamps and scoped indexes support the authorization checks and audit trail.

## 3. Prisma migration

The additive [20261118150000_tenancy migration](../../backend/prisma/migrations/20261118150000_tenancy/migration.sql) creates six tables, adds the nullable session selection, and inserts readiness marker 3. Existing users, authentication records and previous readiness markers are preserved. Both `migrate deploy` and `migrate dev` applied it to separate local MariaDB 11.8.9 databases with Prisma 7.10.1. `migrate status` was current, and the migrated database matched the Prisma schema.

## 4. Tenant middleware design

The shared session resolver authenticates the request. Mutations use session-bound CSRF and an approved origin. Tenant middleware verifies the path against the database session and current membership, resolves the tenant status, and attaches the verified scope. Handlers check named permissions. Services recheck membership, selection and permission inside the transaction and query tenant-owned resources by the verified tenant ID and record ID. Status and ownership writes serialize on an InnoDB row lock. [OWASP object-level authorization](https://api-security.owasp.org/editions/2023/en/0xa1-broken-object-level-authorization/) · [MariaDB row locking](https://mariadb.com/docs/server/reference/sql-statements/data-manipulation/selecting-data/for-update)

## 5. Permission matrix

| Role | Scope |
| --- | --- |
| Owner | Tenant profile, team and ownership management, billing permissions and archive. |
| Manager | Tenant profile and eligible team management. Can manage operator and viewer memberships. |
| Operator | Tenant and team reads and defined permissions for future operational writes. |
| Viewer | Tenant and team reads and defined permissions for future operational reads. |
| Super administrator | Platform summaries, lifecycle mutations and platform audit. |
| Support administrator | Platform tenant summaries with a limited response. |

The [authorization guide](../tenancy.md) documents the complete matrix and status-specific rules. Resource-level permissions for future business modules are defined in code.

## 6. Tenant switching implementation

The API validates access to the destination then persists its ID on the current session. An unauthorized switch leaves the previous selection intact. After a successful switch, stale paths to the previous tenant receive 404. Suspending or removing a member clears their affected selections. Suspending or archiving a business clears its selections across sessions. The frontend refreshes selected context and removes the previous detail queries.

## 7. Platform authorization design

The platform API checks an independent role grant and named platform permissions. Support administrators can list minimal summaries. Super administrators can perform audited lifecycle actions and read platform audits. Platform access provides no merchant membership by itself. A compiled CLI grants or revokes roles on verified accounts and records the change. Public signup creates no role grant or tenant membership.

## 8. Files created and modified

| Area | Work |
| --- | --- |
| Backend modules | Added `modules/tenancy` with permission, scope, lifecycle, business, team, tenant router, platform and HTTP helpers. Added reusable auth session middleware and the platform role CLI. |
| Backend wiring | Extended the Prisma schema, added the tenant migration, and updated the Express app, server entry, health baseline, auth router, auth middleware and backend scripts. |
| Frontend | Added the business list and switcher, business profile/detail, team and invitation acceptance screens, reusable permission/error components, and tenant API methods. Updated account navigation, routing, cache invalidation and the shared CSRF mutation helper. |
| Tests | Added MariaDB tenant HTTP tests, a scoped browser fixture and the Playwright tenant workflow. |
| Documentation | Added this report and the tenancy guide. Updated API, testing, security, database design, deployment and README documentation. |

## 9. API endpoints

Tenant endpoints under `/api/v1/tenants` cover create, list, active selection, switch, profile read/edit/archive, roster management, and invitation create/list/revoke/accept. The independent `/api/v1/platform` namespace provides minimal tenant summaries, tenant lifecycle transitions and audit reads. See the [endpoint table](../api-documentation.md).

## 10. Frontend functionality

Account navigation opens a business list and creation form. The user sees the selected business, lifecycle status and current role. Team members can be listed, invited, assigned eligible roles, suspended, reactivated or removed according to returned permissions. Limited roles see an appropriate read view. An invalid or stale business path displays an access error with a link back to the selector.

## 11. Cross-tenant security test results

The MariaDB-backed HTTP suite passed eight results, including the parent result and seven subtests. It verified denial of cross-tenant reads, updates and archives, foreign member and invitation IDs, and tenant selectors passed through headers, query or body. It checked that the other tenant's profile and team remained intact. MariaDB rejected an invitation with an issuer from another business. Invite tests covered verified email binding, expiry, revocation and concurrent single use.

All seven Chrome tests passed. The tenancy scenario authenticated an owner and a separate invitee, created and switched businesses against the built frontend and live API, confirmed the persisted selection, observed a backend 404 for a stale path, accepted a real invitation, and confirmed a viewer could not open an unrelated business or see management controls.

## 12. Role authorization test results

The HTTP suite passed checks for viewer and operator restrictions, manager role ceilings, authorized owner changes, concurrent last-owner protection, support access limits, separation of merchant and platform roles, and role revocation. It also passed checks for expired/revoked sessions, mandatory CSRF, platform suspension and reactivation, membership suspension and removal, and audit writes.

## 13. Build, lint and TypeScript results

Both builds, TypeScript checks and ESLint runs passed. Prisma Client generation and schema verification passed. The regression suites reported 10 backend foundation, five frontend unit, 11 identity integration, and one database foundation result passed. The Vite build emitted non-blocking dependency comment-annotation warnings.

## 14. Known limitations and blockers

Invitation delivery uses a manually shared link. Live email and Google OAuth credential checks from Phase 2 and account-specific Hostinger verification remain open. Phase 3 provides API and CLI foundations for platform administration. The full dashboard, approval workflow and later shipping and billing modules await their respective phases.
