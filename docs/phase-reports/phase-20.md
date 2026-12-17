# Phase 20 report — Settings, branding and merchant configuration

## Verdict

**PHASE 20 COMPLETE WITH DOCUMENTED LIMITATIONS**

Phase 20 is complete for local development. Merchant profile settings, operational preferences, branding controls, notification preferences and bounded platform settings are persisted through the Express API, rendered in the client and platform portals, permission checked, revision checked and audited. No production, Hostinger, live payment, live courier or real-customer operation was performed.

## Initial gap analysis

The existing workspace had a small business profile surface (name and contact fields), persisted notification preferences and a platform-settings placeholder. It did not have a complete merchant profile, tenant-level operational defaults, branding configuration, platform defaults, scoped settings permissions or revision-safe settings writes. Phase 20 filled those gaps without changing the order, shipment, payment or courier workflows.

## Delivered scope

### Merchant profile

- Added legal name, address lines, city, region, postal code, country, website, description and tax ID to the tenant profile.
- Contact email and phone remain validated values; blank values normalize to `null`.
- Legal name and tax ID changes are owner-only. Ordinary profile edits use the explicit `settings.business.manage` permission.
- Existing tenant profile reads continue to use the tenant scope helper, so the new fields do not bypass tenant isolation.

### Tenant operational settings

- Added one `TenantSettings` row per tenant with timezone, date/time format, currency, weight and dimension units, default package dimensions/weight, label format, order filter, shipment filter and a revision number.
- Defaults are deterministic and are created on first read or update.
- Updates use `expectedRevision` and return a conflict instead of silently overwriting a concurrent change.
- Supported timezone identifiers are an approved finite list (`Asia/Kolkata`, `UTC`, `Asia/Dubai`, `Europe/London`, `America/New_York`, `America/Los_Angeles`); invalid values are rejected.

### Branding and preferences

- Added display name and primary/secondary six-digit hex colors.
- The merchant settings page shows a live color/display preview and keeps notification preferences in the same settings workspace.
- Logo uploads and asset storage are intentionally not enabled; the UI explains that secure storage policy is still required.

### Platform settings

- Added a singleton `PlatformSettings` record for display/support contacts, default locale/timezone/currency/units, bounded import/support limits, maintenance mode/message and operational-notification defaults.
- `SUPER_ADMIN` can read and update platform settings. `SUPPORT_ADMIN` can read them but receives `403` on mutation. No secret/provider credential editor was added.

### API and authorization

- Tenant settings: `GET/PATCH /api/v1/tenants/:tenantId/settings`.
- Existing tenant profile update: `PATCH /api/v1/tenants/:tenantId`.
- Platform settings: `GET/PATCH /api/v1/platform/settings`.
- Added `settings.read`, `settings.manage`, `settings.business.manage`, `settings.branding.manage` and `platform.settings.read/manage` to the explicit permission registry. Existing `tenant.settings.manage` compatibility remains intact.
- Settings writes emit `TENANT_PROFILE_UPDATED`, `TENANT_SETTINGS_UPDATED` or `PLATFORM_SETTINGS_UPDATED` audit events with revision metadata.

### UI

- `/app/settings` now renders the merchant profile, operational preferences, branding preview and notification preferences.
- `/admin/settings` renders the platform settings workspace with support-admin read-only behavior.
- Navigation and business-detail edit affordances use the new settings permissions.
- The browser test assertion for the initial workspace was made resilient to a restored active tenant; it still verifies tenant switching, persisted profile edits, access boundaries and settings pages.

## Database and Prisma

- Migration: `backend/prisma/migrations/20261204100000_settings/migration.sql`.
- The migration is additive: tenant columns, `tenant_settings`, `platform_settings`, defaults, primary keys and foreign keys were added; no historical data was rewritten.
- Prisma provider remains `mysql`; Prisma Client is 7.10.1 with the MariaDB adapter.
- Local MariaDB verified as 11.8.9 on `127.0.0.1:43306`.
- The development and regression databases each report all 16 migrations applied and up to date.
- Prisma generation, schema validation, foreign-key enforcement, transaction rollback and optimistic revision conflicts were exercised by the settings and foundation tests.
- No Hostinger account credentials were available, so Hostinger production connectivity is not claimed.

## Files created or materially changed

- `backend/prisma/schema.prisma`
- `backend/prisma/migrations/20261204100000_settings/migration.sql`
- `backend/src/modules/settings/{validation,service,router}.ts`
- `backend/src/modules/tenancy/{businesses,permissions,platform,router,scope}.ts`
- `backend/tests/settings.test.ts`
- `frontend/src/services/settings-api.ts`
- `frontend/src/services/tenant-api.ts`
- `frontend/src/pages/settings/{MerchantSettings,PlatformSettings}.tsx`
- `frontend/src/pages/portal/{ClientPortal,AdminPortal,navigation}.ts*`
- `frontend/src/pages/business/BusinessDetails.tsx`
- `frontend/src/styles/shipping.css`
- `frontend/tests/portals.spec.ts`
- `backend/package.json` and lockfile (targeted `cross-spawn` override)
- `docs/MASTER-DEVELOPMENT-ROADMAP.md`

## Verification evidence

| Check | Result |
| --- | --- |
| Prisma generation | Passed (Prisma 7.10.1) |
| Prisma migration status | Passed: 16/16 applied in development and regression DBs |
| Phase 20 focused backend test | Passed: 1/1 |
| Backend unit suite | Passed: 61/61 |
| Existing backend integration regression | Passed: 104/104 across DB, auth, tenancy, onboarding, billing, orders, shipments, tracking, labels, readiness, dashboard, financial and notifications |
| Backend typecheck/lint/build | Passed |
| Frontend typecheck/lint/build | Passed; build emitted only non-fatal Rollup warnings about third-party Zod annotations |
| Frontend unit tests | Passed: 8/8 |
| Browser portal/API integration | Passed: 4/4 in Playwright, including settings persistence, tenant switching, protected routes and support-admin read-only platform settings |
| CORS, CSRF, error and unauthorized-request coverage | Passed in the existing foundation/integration suite |
| Production dependency audit | Passed: 0 vulnerabilities in backend and frontend after the targeted `cross-spawn` override |
| `git diff --check` | No whitespace errors; Git reported only expected line-ending normalization warnings |

## Documented limitations and follow-up

- No logo/file upload, object storage, image transformation, malware scanning or signed asset delivery exists yet.
- Contact changes are validated and persisted, but no email/SMS verification or re-authentication challenge is implemented.
- The timezone validator intentionally supports a finite approved set rather than every IANA identifier.
- Operational defaults are stored and displayed, but a later workflow pass is still needed to apply every default automatically across all order, label and shipment creation paths.
- Platform settings are deliberately nonsecret and bounded; provider credentials, deployment secrets and environment editing remain outside the UI.
- Only local synthetic databases and fixtures were used. Hostinger MariaDB access, production HTTPS, live email, Razorpay, courier APIs and customer data were not tested.
- Phase 21 and later business modules were not started.

