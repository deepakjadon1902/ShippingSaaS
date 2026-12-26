# Verification plan

Run phase-appropriate lint, type checks, builds, unit tests and integration tests using locked dependencies. Record exact commands, status, evidence, environmental constraints and skipped checks in each phase report. Use an isolated database for automated tests and approved sandbox accounts for external verification. Test database integrations against the development engine and production parity in staging once the Hostinger engine is approved.

## Phase 1 acceptance

| Check | Evidence |
| --- | --- |
| Independent frontend and backend | Clean installs, separate scripts, lint, type-check and production builds. Actual Vite and Express processes each start on configured local ports. |
| Browser to API | Load the Vite app in a browser and observe the centralized client call `/api/v1/health/live` through the proxy and render the result. Check a sanitized failed request and request cancellation. |
| Readiness | Confirm the endpoint returns 503 for an unavailable database. With dedicated development credentials, verify a real Prisma query returns 200 and confirm that liveness remains independent. |
| Browser origins and server errors | Exercise the configured origin and preflight, explicit denial for a foreign origin, and a sanitized error response with request ID. Verify credential-compatible CORS headers. |
| Production API configuration | Build against a staging/API test origin, serve the frontend build and verify the client targets that origin. Validate the Vite fallback path and API base handling. |
| Authentication foundation | Phase 1 checks protected-route 401 behavior, cookie settings and the CSRF middleware in isolation. Phase 2 is the full-stack acceptance point for actual session cookies, login/logout and browser CSRF. |

### Phase 1 test commands

Run `npm run typecheck`, `npm run lint`, `npm run build` and `npm test` at repository root. Backend generation runs before compilation. Run `npm --prefix backend run db:validate` to validate the schema. Before running database integration, set `TEST_DATABASE_URL` to a dedicated loopback MariaDB database with a name ending in `_test`. Apply `db:migrate:deploy` to that same database using a dedicated migration credential, and run `npm --prefix backend run test:db`. The database suite creates and drops two disposable fixture tables for transaction and foreign-key tests.

Run `npm run test:browser` after compiling the backend and installing Playwright Chromium (or set `PLAYWRIGHT_CHANNEL=chrome` to use an installed copy). It launches Express, Vite and a separate Vite build with an absolute API origin. Include the test database URL to exercise real success via Prisma. The browser suite also runs a separate server configured with an unavailable loopback database to verify a sanitized failure. The authorization route must reject anonymous requests in Phase 1. Actual sessions and authenticated tenant behavior have separate Phase 2 and Phase 3 acceptance.

## Phase 2 verification

Run `npm --prefix backend run test:auth` after Prisma generation and migration with `TEST_DATABASE_URL` pointing to a dedicated migrated loopback database ending in `_test`. This exercises real auth requests and MariaDB operations with controlled email and Google fixtures. Run the browser suite with the same database URL for the complete registration, login and logout path. The actual Google exchange and delivered Resend messages require separate staging credentials in a controlled environment.

## Phase 3 verification

Apply the migrations to a dedicated loopback MariaDB schema ending in `_test` and set `TEST_DATABASE_URL`. Run `npm --prefix backend run test:tenancy` for database-backed isolation, roles, lifecycle and session enforcement. Run `npm run test:browser` after building the backend. Playwright authenticates against the real API, creates and switches businesses, accepts an invitation, and verifies the access error for an unauthorized business path. Its fixture creates disposable verified test accounts.

## Phase 4 verification

Run the frontend and backend builds, type checks and lint, then run the existing unit, MariaDB and browser suites. The built-output Playwright suite checks the public navigation and metadata, both portal access paths, live tenant switching, logout and session expiry, mobile navigation, and support versus super-admin access. Fixture users and their businesses are created in and removed from a dedicated local database. The marketing pages can be rendered with the backend offline.

## Phase 5 verification

Apply the onboarding migration to an isolated loopback MariaDB test database and provide `TEST_DATABASE_URL`. Run `npm --prefix backend run test:onboarding` for the permission, lifecycle, concurrency, catalog, audit and isolation cases. Run the complete browser suite against the compiled application for the owner and reviewer flow and previous regressions. The older lifecycle regressions now exercise preserved active records and assert a 409 when a new pending business attempts direct activation.

## Phase 6 verification

Migrate the dedicated loopback MariaDB database and provide `TEST_DATABASE_URL`. Run `npm --prefix backend run test:billing`. For browser contract coverage, set `BILLING_BROWSER_FIXTURE=1` and run the built frontend Playwright suite. The fixture intercepts only the Cashfree protocol and browser script with test-only data. Run a separate authorized staging test using Cashfree Sandbox and the procedure in [deployment](deployment.md#phase-6-billing).

## Phase 7 verification

Apply the migrations to a dedicated loopback MariaDB schema ending in `_test` and provide `TEST_DATABASE_URL`. Run `npm --prefix backend run test:orders` for transactional orders, workbook validation and import reconciliation. Run the built Playwright suite with the same database. Set `BILLING_BROWSER_FIXTURE=1` to include the Phase 6 browser regressions. Workbook fixtures contain only synthetic data.

## Phase 8 verification

Apply the migrations to a dedicated loopback MariaDB schema and run `npm --prefix backend run test:shipments` with `TEST_DATABASE_URL`. To include the dedicated courier browser fixture, run the browser suite with `COURIER_BROWSER_FIXTURE=1` and `BILLING_BROWSER_FIXTURE=1`. The fixture is test-only and uses synthetic credentials and deterministic outcomes. Provider sandbox verification requires separately authorized account access. See the [Phase 8 provider matrix](phase-reports/phase-8.md).

## Business and release checks

- Use real database fixtures for session revocation, tenant roles, cross-tenant IDs in path/body/query/headers, membership removal, pagination scoping, import access, label downloads, report aggregates and separate platform guards. Cover transactional role and state changes and cross-tenant foreign key rejection.
- Verify plan and service limits under concurrent requests. Confirm Cashfree hosted checkout and raw-body-signed webhooks plus invalid, duplicate and out-of-order events in Sandbox. Assert idempotent payment, subscription and invoice writes and compare amounts across server and gateway. Exercise expiry, grace, renewal and reactivation.
- Test order edits, referenced data constraints, bulk selection, Excel preview/confirm separation, row duplicate handling, retries and file abuse limits. For courier adapters, include missing credentials, incompatible product, authentication failure, timeouts and ambiguous provider acceptance with no duplicate booking. Confirm status, timestamp and event precedence with real sandbox fixtures.
- Test queue lease expiry, race conditions, bounded batches, claim fencing, dead letters, retry timing, provider rate limits and process exit. Verify staging UTC cron executions and delivery metric denominators, including missing event timestamps. Validate A4 and thermal PDFs at physical dimensions and check barcode/QR readability from rendered output.
- Test accessibility and viewport behavior, direct navigation, credentialed HTTPS CORS, hardened headers, redacted logs, provider egress safeguards, performance at expected shipment volume and backup restoration. Use dedicated test tenants and verify that monitoring alerts fire in staging. Production release includes an isolated restoration drill and post-release checks.
