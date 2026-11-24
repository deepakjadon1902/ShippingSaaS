# Phase 2 report · Authentication and identity management

18 November 2026

## 1. Authentication architecture

The existing React frontend and Express backend now support business-owner identity registration, email verification, password and Google sign-in, password recovery, logout, persistent sessions, rate limits and audit events. All authentication routes use the same versioned API, request correlation, error envelope and frontend Fetch client. An unverified account can sign in to its identity page to request verification. The registration records an owner identity and the submitted business name. Tenant membership and business approval have separate phases.

## 2. Database changes and migrations

The additive [authentication migration](../../backend/prisma/migrations/20261118120000_authentication/migration.sql) creates eight InnoDB tables. They cover users, sessions, email-verification tokens, password-reset tokens, OAuth identities, OAuth attempts, audit events and rate limit counters. Email, token digests and provider identity mappings have uniqueness constraints. The migration adds the schema readiness marker for Phase 2 and preserves the Phase 1 baseline. Prisma still uses the MariaDB adapter with `provider = "mysql"`.

## 3. Files created and modified

| Area | Changes |
| --- | --- |
| Backend additions | `src/config/auth-env.ts`, `src/modules/auth/{credentials,email-delivery,google,persistence,router,security,sessions,validation}.ts`, the authentication migration and `tests/auth.integration.ts`. |
| Backend updates | Dependency manifest and lockfile, environment example, Prisma schema, Express app and server entry, database readiness check, authentication boundary, CORS exposed headers and centralized errors. |
| Frontend additions | `src/pages/auth/{Account,EmailPages,Login,Register,forms}.tsx`, `src/services/{auth-api,browser-api}.ts` and `tests/auth.spec.ts`. |
| Frontend updates | App routes, service status navigation and API wrapper, and browser server test setup. |
| Documentation | Added the [authentication guide](../authentication.md) and this report. Updated the README, API, deployment, security and testing guides. |

## 4. API endpoints

Added `GET /csrf`, `POST /register`, `POST /login`, `POST /logout`, `GET /me`, `POST /verify-email`, `POST /resend-verification`, `POST /forgot-password`, `POST /reset-password`, `GET /google`, `POST /google/link`, and `GET /google/callback`, all under `/api/v1/auth`. The Phase 1 `GET /session` path now uses the real session guard. See [API contracts](../api-documentation.md).

## 5. Frontend screens

Added responsive registration, sign-in, email verification and resend, forgot password, reset password and protected account routes. The account screen shows verified status and sign-in methods, and supports linking Google when enabled. Forms include pending states, safe server and field errors, required labels, and recovery navigation. The status screen links to sign-in.

## 6. Sessions and cookies

Session tokens are 256-bit, opaque and stored as SHA-256 digests. Session resolution checks revocation, absolute expiry and idle expiry. Successful sign-in rotates the current session. Logout revokes it. Password reset revokes all sessions for the affected account. Hosted cookies are host-only, `Secure`, `HttpOnly`, and `SameSite=Lax`. CSRF protection requires an approved origin and the signed anonymous or session-bound value on mutations. Login is rate-limited atomically per account and IP through MariaDB.

## 7. Email verification

Verification links use single-use hashed tokens with 24-hour expiry. Resend is rate-limited. A transaction consumes a valid token and sets the verification timestamp. A test-only in-memory mailbox captures verification messages for the local tests. The Resend adapter reports provider acceptance or unavailability. Registration can finish while email configuration is absent and the browser reports that delivery is unavailable.

## 8. Password reset

Reset requests return the same acceptance response whether or not a password account exists, with a response timing floor and shared rate rules. A 30-minute hashed token authorizes one password replacement. The transaction updates the Argon2id hash, invalidates outstanding reset tokens, and revokes existing sessions. Rejected, expired and replayed attempts are audited without storing secrets.

## 9. Google OAuth

Google Auth Library generates the OpenID Connect authorization URL and performs the token exchange and signature validation. The app validates nonce, browser binding, single-use state, verified email claims and configured audience. Established Google identity is keyed by a digest of the provider subject. An existing email match requires explicit linking from a password-reauthenticated session. Local tests exercise state, replay, matching, linking and callback error handling with an injected identity provider. The actual Google exchange and consent flow await credentials.

## 10. Security test results

| Suite | Local evidence |
| --- | --- |
| MariaDB authentication integration | Eleven results passed, including nested HTTP cases. Covered duplicate and invalid signup, Argon2id and token hashes, wrong password, verification expiry and concurrent reuse, resend and reset limits, generic recovery responses, session rotation, idle and absolute expiry, reset and logout revocation, CSRF and hosted cookie attributes, OAuth state replay/browser mismatch and safe account linking. |
| Google library and provider boundary | The real library generated the OpenID Connect and S256 PKCE URL. The callback, account creation, linking and sanitized errors were exercised with a deterministic provider fixture. |
| Foundation regression | Ten backend, five frontend and one MariaDB foundation result passed. |
| Browser integration | All six Chrome cases passed with running Vite, Express and local MariaDB. Covered the built frontend's registration, invalid password response, protected account, session persistence across reload, HttpOnly cookie privacy, empty browser storage and logout. Also covered recovery route navigation and fragment removal, plus the four Phase 1 connectivity cases. |
| Hosted delivery | Pending a verified sender and Resend credentials. Local verification and recovery used captured mail and real MariaDB writes. |

## 11. Build, lint and TypeScript

Vite and Express production builds, both TypeScript checks, ESLint and Prisma Client generation passed. The additive migration applied successfully through both `prisma migrate deploy` and `prisma migrate dev` on separate test and development schemas. The database and browser test commands were `npm --prefix backend run test:auth`, `npm --prefix backend run test:db`, and `npm run test:browser` with an isolated database. See the [testing guide](../testing.md). Vite emitted non-blocking comment-annotation warnings from a dependency.

## 12. Missing external credentials

- Google OAuth web client ID and secret, with the callback URI and consent configuration registered for staging and production.
- Resend API key and verified sender address for the applicable environment.
- Account-specific Hostinger staging database and verified reverse proxy settings for a hosted browser/HTTPS authentication test. A unique `AUTH_SECRET` is required in each hosted environment.

## 13. Remaining risks and blockers

Run live Google and mail verification on staging once their settings are available. Verify expected proxy addresses, HTTPS redirects, callback query log redaction, and browser cookie behavior on the deployed same-site origins. Prepare expiry cleanup and audit retention before launch. Local verification used MariaDB 11.8.9 with Prisma 7.10.1. Hosted workflows remain unverified. Phase 3 awaits approval.
