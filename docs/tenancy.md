# Multi-tenancy and authorization

Phase 3 adds shared-schema tenant isolation to the existing Express, Prisma, MariaDB and session stack. A user identity can join multiple businesses through `TenantMembership`. Public signup continues to create the identity only. A signed-in user with verified email can explicitly create a business, which creates a `PENDING` tenant and its active owner in one transaction.

## Request and selection flow

1. Session middleware validates the HttpOnly session cookie against MariaDB. Mutation requests also require the session-bound CSRF value and an approved browser origin.
2. `POST /api/v1/tenants/select` accepts a destination selector, verifies the authenticated user's active membership and the business status, then writes the selected tenant to the existing server-side session. Selections are scoped to one session. A new login starts with no selected business.
3. Tenant resource middleware requires the URL tenant ID to match the current selection, reloads the membership and tenant status, and attaches verified scope to the request. Routes check named permissions. Services re-read authorization inside the transaction that reads or changes the resource. Membership and invitation queries include the verified tenant ID.
4. Tenant writes lock the tenant and revalidate the live session. Ownership changes are serialized under the tenant lock. Suspending/removing a membership clears sessions selected for that member and tenant. Suspending or archiving a business clears all sessions selected for it. After a switch, an older scoped request is rejected when its tenant no longer matches the server selection.

Unauthorized business or member identifiers receive 404. Known missing permissions receive 403. The API rejects `X-Tenant-ID` and validates supported query and body fields. The pagination cursor is applied within the same tenant or membership filter. Future resource services must use the same scope and tenant-qualified database lookups. [OWASP object-level authorization](https://api-security.owasp.org/editions/2023/en/0xa1-broken-object-level-authorization/) · [MariaDB row locking](https://mariadb.com/docs/server/reference/sql-statements/data-manipulation/selecting-data/for-update)

## Tenant permission matrix

| Capability | Owner | Manager | Operator | Viewer |
| --- | --- | --- | --- | --- |
| View selected business, roster and ordinary business reads | Yes | Yes | Yes | Yes |
| Operational permissions for orders, shipments and labels | Yes | Yes | Yes | |
| Edit profile and settings, manage courier assignments, and use management export/delete permissions | Yes | Yes | | |
| Invite, change or remove eligible team members | Yes | Operators and viewers | | |
| Grant ownership to an existing active member | Yes | | | |
| View/manage billing and archive the business | Yes | | | |
| Enter platform administration using this role | | | | |

Pending businesses can use profile, team, owner onboarding and billing functions within the member's role. Billing endpoints also check checkout eligibility. Active businesses with a paid-term history need a current entitlement for operational permissions. Expired or held subscriptions retain owner billing access while the business itself is selectable. Suspended businesses appear with their status in the business list. Only pending and active businesses can be selected. Archival is terminal through the tenant API, retains stored records and requires any open checkout to be resolved. The platform lifecycle endpoint can suspend or reactivate an existing active business. [Onboarding and payment gates](onboarding.md) · [Billing lifecycle](phase-reports/phase-6.md)

## Membership and invitations

`TenantMembership` has one row per user and business. Suspension can be reversed. Removal clears access and can only be reversed through a fresh invitation that the user accepts. The service protects the last active owner from concurrent removal, suspension or demotion. Owners can promote an existing active member to owner. Invitation roles are manager, operator or viewer within the issuer's permission ceiling.

An invitation token is random, stored as a SHA-256 digest, and expires after 72 hours. The issuing manager sees the shareable link once. The frontend keeps the raw link in component state and strips its token fragment from the recipient's navigation. The issuer shares the link with the invited person. Acceptance requires a signed-in, verified account whose email matches the invitation and a currently authorized issuer. A tenant-scoped transaction consumes the invite and creates or restores the membership. Issuing a replacement to the same email invalidates the previous token. Invite history displays the latest record per email with pending, accepted, expired or revoked state. The composite issuer foreign key requires the issuer membership to belong to that tenant.

## Platform access and audit

`PlatformRoleGrant` is independent of all tenant memberships. A support administrator can list minimal business summaries. A super administrator can also change lifecycle state and read platform audit events. Platform users must satisfy ordinary membership checks when using tenant routes. The super administrator's permissions for subscriptions, couriers and settings have no corresponding endpoints in Phase 3.

Grant or revoke an administrator only through a controlled deployment shell with authorized database credentials and the compiled backend. The target must be an existing verified user when granting. The CLI records the target, old and new role, and source. Maintain the human operator identity through deployment shell auditing. After revocation, the platform guard reads current grants on the next request.

```sh
npm --prefix backend run platform:role -- grant USER_UUID SUPER_ADMIN
npm --prefix backend run platform:role -- grant USER_UUID SUPPORT_ADMIN
npm --prefix backend run platform:role -- revoke USER_UUID
```

Tenant audit events cover creation, profile edits, invitation lifecycle, membership changes and tenant status changes. Platform lifecycle writes add a separate audit event in the same database transaction. Events reference the request correlation ID and applicable actor and tenant. They exclude raw invitation tokens and credentials.
