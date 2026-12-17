# Phase 23 — Full-System Testing and Product Acceptance

Status: **PHASE 23 COMPLETE WITH DOCUMENTED LIMITATIONS**

Date: 2026-12-05 (Asia/Calcutta)

## Executive conclusion

The product is functionally accepted for local development and is ready to proceed to deployment-preparation work. It is not approved for production deployment. No critical or high-severity application defect remained after the local regression pass, but production release is blocked by missing Hostinger/provider evidence, the dependency advisories and the local browser print-popup limitation recorded below.

This phase did not configure Hostinger, DNS or production domains; connect a production database; enable live couriers; use real payment credentials; send email; use customer data; or claim an independent penetration test.

## Audit scope and evidence

The mandatory baseline review covered the master roadmap, all available Phase 0–22 reports, the current Git status/diff, application documentation, package/test scripts, environment templates, Prisma schema and all 18 migrations. The public marketing site, merchant portal, platform portal, backend modules, frontend routes, authentication/session boundary, tenant scope, billing, orders/imports, courier operations, tracking, labels, finance, notifications, support, settings and background jobs were inspected.

The pre-existing dirty worktree from Phases 0–22 was preserved. No historical migration was rewritten.

## Product acceptance matrix

| Feature/module | Intended role | Expected behavior | Existing implementation and evidence | Missing/defect | Status |
| --- | --- | --- | --- | --- | --- |
| Public website | Anonymous visitor | Homepage, navigation, pricing, contact, legal pages, metadata, responsive navigation and honest service copy | Nine public pages are prerendered; public browser flow passed at 1440×1050 and 390×844, including keyboard menu operation, links, metadata and deep links | Pricing and contact are informational; no production commercial/provider proof | Accepted locally with commercial-content limitation |
| Authentication and onboarding | Visitor, owner, platform administrator | Registration, verification, login/reset, session rotation/revocation, business approval, plan/provider assignment and payment gates | Auth 11/11; onboarding 6/6; browser auth and onboarding journeys passed; approval/payment state gates are enforced server-side | OAuth, email receipt and real payment remain fixture/external boundaries | Accepted locally with external-service limitation |
| Tenant/team management | Owner, manager, operator, viewer, platform roles | Switching, invitations, role ceilings, suspension/revocation, last-owner protection and cross-tenant denial | Tenancy 8/8; direct HTTP authorization, BOLA/BFLA and stale-session checks passed; browser tenancy journey passed | Invitation email delivery is not externally verified | Accepted locally |
| Billing/subscriptions | Merchant, platform billing administrator | Checkout, verification, webhook idempotency, renewal/failure/grace/cancel/refund history and reconciliation | Billing 12/12 on clean `_test` schema; fixture-backed browser billing journeys passed; platform review paths are permissioned | No real Razorpay account or payment was used | Accepted locally with fixture limitation |
| Orders/imports | Merchant owner/operator | Drafts, edits, confirmation, multi-item orders, bulk actions, XLSX mapping/preview/duplicate detection/failed rows and tenant isolation | Orders/imports 8/8; browser manual and XLSX journeys passed; retry/idempotency and tenant checks passed | Larger production-volume throughput is not claimed | Accepted locally |
| Couriers/shipments | Merchant, platform courier administrator | Capability evidence, credential safeguards, rates/serviceability, booking, ambiguous outcomes, AWB, pickup/cancel and admin reconciliation | Courier contract tests, shipments 12/12, local adapter browser journey passed; all eight providers remain live-disabled | No authorized live/sandbox account evidence | Accepted locally with provider limitation |
| Tracking | Merchant, platform operations | Signed ingestion, polling, normalization, deduplication, timeline, reconciliation, retry and monitoring | Tracking 7/7; 09:00 and 18:00 Asia/Kolkata schedule assertions; local fixture browser tracking journeys passed | Hosted cron and live carrier feeds are unverified | Accepted locally with scheduling/provider limitation |
| Labels | Merchant, platform label administrator | Single/bulk A4/thermal labels, PDF/ZIP download, print intent, ownership, encryption and expiry | Labels 6/6; PDF/ZIP download and encrypted storage tests passed; fixture browser label workflow generated and downloaded files | One Chromium blob-popup print assertion failed; physical printers and hosted asset restore are unverified | Accepted locally with documented medium limitation |
| Financial operations | Merchant finance role, platform finance role | COD ledger, settlement import/preview/validation, immutable postings, reconciliation, adjustments, reversals, exports and tenant scope | Financial 16/16; Decimal arithmetic, rollback, idempotency and permission tests passed; browser financial workspace passed | Authoritative carrier settlement source is not connected | Accepted locally with source limitation |
| Notifications | Merchant, platform communications role | In-app inbox, preferences, mandatory security notices, outbox, retries, signed delivery events and recipient isolation | Notifications 8/8; browser inbox/read flow passed; templates escape user content | No real email delivery or provider receipt | Accepted locally with external-service limitation |
| Customer support | Merchant, support/platform roles | Case lifecycle, assignment, replies, private notes, escalation, resolution/reopen, context, export and audit | Support lifecycle/isolation/privacy tests passed in backend unit suite; bounded timeline/export and role gates inspected | No external attachment/file policy; browser case journey is not separately scripted | Accepted locally with coverage limitation |
| Settings/branding | Merchant owner, platform settings role | Scoped profile/preferences/branding, revision conflicts, audit and safe defaults | Settings test passed; merchant/platform boundaries and revision checks verified | Logo/file storage and contact-change verification remain deferred | Accepted locally with documented limitation |
| Background operations | Worker, platform operations role | Atomic claim, lease, retry/backoff/dead-letter, schedules, bounded execution, graceful shutdown and audited recovery | Automation unit 1/1; readiness 2/2; full backend unit 62/62; explicit 09:00/18:00 schedule assertions passed | Hosted scheduler and retention cleanup are unverified | Accepted locally with hosted-scheduler limitation |

## Route and API inventory

The inventory was generated from `frontend/src/ApplicationRoutes.tsx`, portal navigation definitions and every `backend/src/modules/**/*.ts` router declaration. All protected route families use the server session, selected-business context and permission checks; mutation routes additionally require trusted Origin/CSRF policy. Invalid identifiers, stale revisions, missing records and wrong-tenant selectors are covered by integration tests and return sanitized structured errors.

### Frontend route families

| Surface | Route families | Auth/permission behavior | Evidence |
| --- | --- | --- | --- |
| Public | `/`, `/features`, `/how-it-works`, `/pricing`, `/about`, `/contact`, `/faq`, `/privacy`, `/terms` | Anonymous; metadata/canonical/noindex behavior is route-aware | Public browser flow and prerender output |
| Identity | `/login`, `/register`, `/verify-email`, `/forgot-password`, `/reset-password`, `/account`, `/accept-invitation` | Anonymous entry where appropriate; account and invitation state guarded by API session/email rules | Auth and tenancy integration/browser suites |
| Merchant portal | `/app`, `/app/orders/**`, `/app/imports/**`, `/app/shipments/**`, `/app/tracking/**`, `/app/labels`, `/app/financial`, `/app/support/**`, `/app/team`, `/app/onboarding`, `/app/billing`, `/app/settings`, `/app/profile`, `/app/reports` | Active tenant plus page permission; UI visibility is not the security boundary | Direct API authorization plus browser portal/workflow tests |
| Platform portal | `/admin`, `/admin/businesses`, `/admin/access`, `/admin/approvals/**`, `/admin/plans`, `/admin/couriers/**`, `/admin/assignments/**`, `/admin/subscriptions/**`, `/admin/payments`, `/admin/financial`, `/admin/communications`, `/admin/shipments`, `/admin/tracking`, `/admin/labels`, `/admin/jobs`, `/admin/support`, `/admin/audit`, `/admin/settings` | Separate platform-role grant and route permission; merchant ownership never grants platform access | Tenancy/platform, operations, finance and portal tests |

### Backend API families

| API family | Authentication/context | Validation and success behavior | Denial/negative evidence |
| --- | --- | --- | --- |
| `/api/v1/health/*` | Anonymous | Strict query schemas; liveness, readiness and worker queue status | 422 for query errors, sanitized 503 for unavailable DB/worker |
| `/api/v1/auth/*` | Anonymous or true session per endpoint | Zod body schemas, CSRF for mutations, generic reset responses | 401/403, replayed token/state, throttled bad credentials and forged cookies tested |
| `/api/v1/tenants/*` | Authenticated session and selected tenant | Tenant creation/selection/invitation and scoped records | Cross-tenant IDs, stale membership, revoked session and role ceilings tested |
| `/api/v1/platform/*` | Authenticated platform grant | Explicit `platform.*` permissions, bounded pages and safe projections | Merchant/support separation, self-escalation and unauthorized admin actions tested |
| `/api/v1/onboarding/*` | Tenant/platform permission | Revision-safe state, catalog and payment gates | Concurrent/replayed reviews and forbidden transitions tested |
| `/api/v1/billing/*` | Tenant billing permission or platform subscription permission | Checkout/payment/subscription schemas, idempotency and webhook verification | Wrong amount/currency/signature, replay, wrong tenant and failed-payment paths tested |
| `/api/v1/orders*`, `/api/v1/order-imports*` | Tenant order permission | Bounded JSON/XLSX input, workbook safety, preview/confirm and export projection | Formula/rich text/oversize/duplicate/cross-tenant/retry cases tested |
| `/api/v1/shipping/*`, `/api/v1/shipments/*`, `/api/v1/courier-*` | Tenant shipment permission or platform courier permission | Capability evidence, credential binding, rate/booking lifecycle and lookup-only uncertainty recovery | Live-disabled catalog, AWB collision, ambiguous operation and unauthorized credential access tested |
| `/api/v1/tracking*`, `/api/v1/tracking-webhooks/*` | Tenant tracking permission or platform courier permission | Signed bounded raw payloads, normalized events, dedupe, retry and reconciliation | Signature/replay/binding/size/rate/tenant checks tested |
| `/api/v1/labels*` | Tenant label permission or platform courier permission | Bounded PDF/ZIP responses, encrypted storage, expiry and ownership | Cross-tenant/file integrity/unsafe provider URL/PDF structure checks tested |
| `/api/v1/financial/*` | Tenant finance permission or platform finance permission | Decimal-safe ledger/settlement/import schemas and CSV projection | Role denial, duplicate posting, rollback, reversal and tenant export isolation tested |
| `/api/v1/notifications*`, `/api/v1/communications*` | Authenticated tenant or platform communications permission | In-app state, preferences, outbox and bounded admin views | Recipient isolation, mandatory security category and signed delivery replay tested |
| `/api/v1/support*` | Tenant support permission or platform support permission | Case/reply/internal-note/assignment schemas and bounded export | Internal-note confidentiality, role denial and cross-tenant context tested |
| `/api/v1/settings*` | Tenant settings permission or platform settings permission | Revision-safe nonsecret settings only | Unauthorized and stale-revision updates tested |
| `/api/v1/operations/*` | Platform operations permissions | Bounded job/schedule views and audited retry/requeue/cancel | Support read-only boundary, stale lease and ambiguous retry restrictions tested |
| `/api/v1/webhooks/*` | Provider signature/replay boundary, not browser session | Raw body limits and provider-specific verification before parse | Invalid signatures, replay and malformed payloads tested |

## End-to-end journey results

| Journey | Result and evidence |
| --- | --- |
| 1. New merchant onboarding | Passed locally: registration, verification/session state, pending business, administrator review, plan/provider assignment and payment-pending gates. Backend onboarding 6/6 and browser onboarding passed. Test payment activation used fixtures only. |
| 2. Team operations | Passed: invitation acceptance, role assignment, switching, revocation and denied access. Tenancy 8/8 and browser tenancy workflow passed. |
| 3. Order to delivery | Passed locally with fixtures: order, confirmation, booking, AWB/shipment state, tracking evidence, label generation/download and delivery-state projection. Orders 8/8, shipments 12/12, tracking 7/7, labels 6/6 and fixture browser workflows passed except the print-popup assertion below. |
| 4. Billing | Passed with isolated fixtures: checkout, authoritative confirmation, activation, history, failure/grace/cancellation/refund paths. Billing 12/12 and fixture browser billing scenarios passed. No real payment occurred. |
| 5. COD settlement | Passed: settlement import/preview, validation, immutable posting, reconciliation, discrepancy, reversal and authorized adjustment. Financial 16/16 plus browser financial workspace. |
| 6. Customer support | Backend lifecycle/privacy/authorization tests passed; merchant/platform support surfaces and bounded export were inspected. A standalone browser case-thread journey is not present, so this is accepted with coverage limitation. |
| 7. Operational recovery | Passed: claim once, stale lease recovery, retries/backoff/dead letters, schedule dedupe, operator permissions and readiness. Automation 1/1, readiness 2/2. |
| 8. Platform oversight | Passed: platform login, business/access review, payment/financial/operations monitoring and audit views. Platform portal browser workflow and direct permission tests passed. |

## Browser and responsive acceptance

- Final fixture-backed run: **22 passed, 1 failed** out of 23 with one worker. The single failure was the merchant label print-popup assertion waiting for a Chromium `blob:` URL; the same workflow successfully generated/downloaded a valid `%PDF-` file and the API print audit request completed. Physical printer output was not tested.
- Non-fixture run: **17 passed, 6 intentionally skipped**. The six skips are the two billing fixture tests and four courier/tracking/label fixture-gated tests. No live-provider result is implied.
- Chromium was tested at 1440×1050 and 390×844. Keyboard menu/focus behavior, mobile navigation, forms, tables, empty/error/loading states and portal redirects were exercised. Firefox, WebKit, a tablet viewport and physical devices were not tested.

## Required verification summary

| Check | Result |
| --- | --- |
| Backend typecheck, lint and production build | Passed serially after Prisma 7.10.1 generation |
| Frontend typecheck, lint and production build/prerender | Passed with HTTPS API origin; the hosted no-environment build fails closed as designed |
| Backend unit suite | **62/62 passed** |
| Backend integration/regression suites on clean `_test` schema | Database 1/1; auth 11/11; tenancy 8/8; onboarding 6/6; readiness 2/2; billing 12/12; orders 8/8; shipments 12/12; tracking 7/7; labels 6/6; dashboard 7/7; financial 16/16; notifications 8/8 |
| Frontend unit suite | **9/9 passed** |
| Browser suites | Fixture-backed 22/23 passed with one documented label-popup limitation; non-fixture 17/23 passed with six intentional skips |
| Prisma validation and generation | Passed; Prisma Client 7.10.1 generated |
| Migration status and read-only schema diff | Both isolated databases current; `No difference detected` for each schema comparison |
| Dependency audit | Frontend: 0 vulnerabilities. Backend: 0 high/critical, six moderate transitive ExcelJS/archiver/glob advisories retained as a documented release gate |
| Patch integrity | `git diff --check` passed |

## Security regression

The consolidated local regression passed authentication/session rotation and expiry, RBAC, tenant isolation, BOLA/BFLA, CSRF/CORS/origin checks, input validation, XSS-safe rendering, webhook signatures/replay, secret redaction, financial idempotency, job authorization, audit access and workbook/PDF/file boundaries. Static review found no `queryRawUnsafe`, `executeRawUnsafe`, `eval`, `new Function` or `dangerouslySetInnerHTML` in application source.

Application security has no open critical/high finding in this local review. This is not an independent penetration test.

## Performance acceptance

| Measurement | Conditions and result |
| --- | --- |
| Frontend production artifact | 22 files, 1,536,252 raw bytes; JavaScript 1,237,693 bytes; largest chunk 476,534 bytes (136,380 gzip from Vite output). |
| Dashboard aggregation | 2,000 orders, 800 shipments and 2,400 tracking events on MariaDB 11.8.9; final integration run reported **92 ms** HTTP aggregation with bounded indexed range plans. |
| Import, label and tracking workflows | End-to-end suites passed (orders 8/8, labels 6/6, tracking 7/7); the harness records suite durations, not production throughput. No production performance figure is claimed. |
| Worker processing | Readiness concurrency test passed with two compiled worker invocations and fresh MariaDB completion records; hosted sustainable throughput remains unverified. |

## Database, migration and restore acceptance

- Local MariaDB **11.8.9-MariaDB** was used on loopback only.
- Prisma ORM/Client **7.10.1**, datasource provider `mysql` and MariaDB adapter generated and validated successfully.
- Both isolated acceptance databases (`shipping_foundation_test` and `shipping_phase16_regression_clean_test`) report all **18 migrations applied**.
- Read-only `prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code` returned **No difference detected** for both databases. The dedicated shadow schema was not reset during this phase.
- Foreign keys, transaction rollback, uniqueness, tenant relationships and financial posting idempotency passed. Historical migration files were not modified.
- A local logical backup/restore rehearsal from the synthetic foundation database into the dedicated browser-test database completed successfully; restored counts were 21 users, 1 order and 0 jobs. This verifies database restoration only. Encrypted label asset restoration across a process restart or hosted private storage remains unverified.

## Defect register

| ID | Severity | Finding | Disposition |
| --- | --- | --- | --- |
| P0/P1 | None | No critical security, financial-integrity, data-corruption or core-application failure survived the clean local regression run. | No release-blocking application defect found locally. |
| M-001 | Medium | Chromium fixture label print flow intermittently aborts while waiting for the popup `blob:` URL (`ERR_ABORTED`); PDF download and print API/audit path succeed. | Documented; physical printer/hosted viewer validation remains a deployment gate. |
| M-002 | Medium | Backend dependency audit reports six moderate transitive `glob`/`archiver` advisories through `exceljs@4.4.0`; `npm audit fix --force` proposes a breaking `exceljs@0.3.0` downgrade. | No unsafe downgrade applied. Targeted minimatch override removed the low minimatch advisory. Re-evaluate ExcelJS/archive dependency before production. |
| I-001 | Informational | Browser evidence is Chromium-only at desktop/mobile sizes; tablet, Firefox and WebKit were not tested. | Add the approved browser/device matrix before production sign-off. |
| I-002 | Informational | Hostinger, live courier/payment/email providers and persistent hosted label storage were not accessible. | External capability gates remain disabled and are explicit release blockers. |
| I-003 | Informational | Shared databases can contaminate fixture assumptions; the clean `_test` schema is required for definitive acceptance. | Acceptance commands now use isolated synthetic schemas; no product defect inferred from stale-fixture failures. |

## Fixes implemented in Phase 23

- Added explicit automated assertions for both 09:00 and 18:00 `Asia/Kolkata` tracking schedules.
- Added narrow `minimatch@11.0.10` overrides under the TypeScript toolchain in backend and frontend package configurations and regenerated lockfiles. Frontend audit is now clean; the backend ExcelJS transitive advisories remain documented.
- No unrelated feature or redesign work was introduced.

## Remaining limitations and external dependencies

- Hostinger MariaDB version/credentials/TLS/network, staging DNS, reverse proxy, cron and deployment persistence are unverified.
- Google OAuth production callback, Resend sender/domain receipt, Razorpay account verification, live carrier contracts/sandboxes and official carrier labels are unverified.
- No real payment, courier request, email, customer data or physical print was used.
- Audit-retention/export policy, hosted scheduler, encrypted-label process restart rehearsal, tablet/browser matrix and independent penetration testing remain outstanding.

## Recommended deployment-preparation checklist

1. Obtain an isolated Hostinger staging target and record MariaDB version, TLS policy, grants, packet/connection limits and backup access.
2. Deploy only reviewed migrations with a dedicated migration identity; verify health, readiness, worker heartbeat and rollback/restore evidence.
3. Configure separate staging secrets for session, label/courier vault, OAuth, mail and payment test mode; keep live enablement off.
4. Verify frontend HTTPS origin, API CORS/cookies/CSRF, DNS/TLS, rewrite rules, body/timeouts, private label storage and cron wrappers.
5. Run authorized provider capability checks one at a time, with synthetic data and explicit evidence; keep unsupported operations disabled.
6. Re-run the browser matrix on Chromium, Firefox, WebKit, tablet and mobile sizes; resolve the label popup/physical-print gate.
7. Reassess the ExcelJS archive dependency advisories and complete an independent security review before production exposure.

## Phase 23 files changed

- `backend/package.json`
- `backend/package-lock.json`
- `backend/tests/automation.test.ts`
- `frontend/package.json`
- `frontend/package-lock.json`
- `docs/MASTER-DEVELOPMENT-ROADMAP.md`
- `docs/phase-reports/phase-23.md`

