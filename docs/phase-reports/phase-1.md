# Phase 1 report · Project foundation

18 November 2026

## 1. Objective

Create independent frontend and backend applications and verify browser-to-Express connectivity with Prisma 7 and MariaDB. The approved production engine is Hostinger-managed MariaDB.

## 2. Features implemented

Built a React 19 and Vite service status screen, a typed Fetch client, a versioned Express API, Prisma schema and migration controls, sanitized errors, correlation IDs, request logging, strict CORS, environment validation, and graceful HTTP/database shutdown. The frontend uses live API responses for status and supports refreshing the checks.

## 3. Files created and final structure

The tree lists the Phase 1 source and configuration. Generated clients, build outputs, installed dependencies and local test data are ignored.

```text
.
├── .gitignore
├── README.md
├── package.json
├── frontend/
│   ├── .env.example
│   ├── components.json
│   ├── eslint.config.js
│   ├── index.html
│   ├── package.json
│   ├── package-lock.json
│   ├── playwright.config.ts
│   ├── tsconfig.json
│   ├── vite.config.ts
│   ├── src/
│   │   ├── App.tsx
│   │   ├── main.tsx
│   │   ├── components/ui/button.tsx
│   │   ├── config/api-base.ts
│   │   ├── pages/ServiceStatus.tsx
│   │   ├── services/api-client.ts
│   │   ├── services/status-api.ts
│   │   ├── styles/index.css
│   │   └── utils/cn.ts
│   └── tests/
│       ├── api-client.test.ts
│       ├── browser-servers.ts
│       └── connectivity.spec.ts
├── backend/
│   ├── .env.example
│   ├── eslint.config.js
│   ├── package.json
│   ├── package-lock.json
│   ├── prisma.config.ts
│   ├── tsconfig.json
│   ├── tsconfig.build.json
│   ├── prisma/
│   │   ├── schema.prisma
│   │   └── migrations/
│   │       ├── migration_lock.toml
│   │       └── 20261118090000_foundation/migration.sql
│   ├── src/
│   │   ├── app.ts
│   │   ├── server.ts
│   │   ├── config/env.ts
│   │   ├── config/logger.ts
│   │   ├── database/client.ts
│   │   └── middleware/
│   │       ├── auth-boundary.ts
│   │       ├── browser-policy.ts
│   │       ├── errors.ts
│   │       └── request-context.ts
│   └── tests/
│       ├── database.integration.ts
│       └── foundation.test.ts
└── docs/
    └── phase-reports/phase-1.md
```

## 4. Files modified

Updated the [architecture](../architecture.md), [database design](../database-design.md), [API documentation](../api-documentation.md), [security design](../security.md), [deployment guide](../deployment.md) and [testing guide](../testing.md). The Phase 0 report retains the historical approval request.

## 5. Database changes

The Prisma datasource uses `provider = "mysql"` with the official `@prisma/adapter-mariadb`. The initial migration creates and seeds `schema_baselines` with InnoDB and utf8mb4. A generated Prisma query for the baseline is the readiness check. The migration and transaction tests used separate loopback development, shadow and test schemas on MariaDB `11.8.9-MariaDB`. Transaction tests used disposable tables outside the application schema and verified a commit, a rollback and rejection of both an orphan insert and a parent deletion. Only the local MariaDB instance was contacted.

## 6. API endpoints created

| Endpoint | Verified behavior |
| --- | --- |
| `GET /api/v1/health/live` | 200, including when the database is unavailable. |
| `GET /api/v1/health/ready` | 200 after querying the migrated database. A real unreachable database returns a sanitized 503. |
| `GET /api/v1/auth/session` | 401 at the protected boundary for anonymous and unverified requests. |

## 7. Frontend functionality

The status screen shows independent API and database results, refreshes both on request, and displays a correlation ID on API errors. The centralized Fetch client validates envelopes with Zod, includes browser credentials, handles errors and cancellation, and supports a configurable HTTPS origin for hosted builds. TanStack Query runs the live checks and React Router handles the page route.

## 8. Security measures

Exact CORS with credentialed allowlisted requests and explicit rejection of foreign origins, Helmet headers, HTTPS configuration enforcement, safe request and response limits, typed input validation, correlation IDs and redaction. The authentication foundation denies requests with no trusted server session, provides secure HTTP-only host cookie settings, and includes a tested session-bound CSRF comparison. Session issuance, login and end-to-end cookie/CSRF verification enter Phase 2. Tenant isolation verification enters Phase 3.

## 9. Tests and checks executed

- `npm run typecheck`, `npm run lint`, `npm test`, and individual application builds.
- `npm --prefix backend run db:generate`, `db:validate`, `db:migrate:deploy`, `db:migrate:status`, `db:migrate:dev` and `test:db` with appropriate local database configuration.
- `npm --prefix frontend run test:browser` using installed Chrome over loopback, with the migrated database and a deliberately unreachable database.
- Built with `VITE_API_BASE_URL=https://api.shipping.brajmart.com` and checked the output for the origin and absence of a synthetic database secret. Attempted a production build using an HTTP API origin and verified rejection.

## 10. Actual results

| Check | Result |
| --- | --- |
| Prisma generation and schema validation | Passed. Prisma Client 7.10.1 generated and the schema validated. |
| Local migrations | Passed. `migrate deploy` applied the initial migration, `migrate status` was current, and `migrate dev` applied the same migration against a separate development database and shadow schema. |
| MariaDB integration | Passed. Verified actual MariaDB 11.8.9, a persisted commit, a rolled-back write, and live InnoDB foreign-key enforcement. |
| Foundation tests | 10 backend and five frontend test results passed, including nested HTTP cases. |
| Browser integration | Four checks passed using Chrome and running Express, Vite and a preview build. Verified the real frontend client over the Vite proxy and the configured cross-origin path, displayed live readiness, displayed the sanitized 503 state, and confirmed 403 for an invalid origin and 401 for anonymous protected access. The final run managed and released the test servers directly. |
| Security and configuration | Verified credentialed allowlisted preflight, rejection of null and lookalike origins, body limits, safe errors, cookie settings, a fixture-backed CSRF token comparison and HTTP production URL rejection. Confirmed the synthetic database secret was absent from the frontend build. |
| Graceful shutdown | The compiled API returned ready, shut down its listener and disconnected Prisma when its SIGTERM handler was invoked in a local smoke probe. |

## 11. Build and type-check results

The backend compiled to `backend/dist/server.js`. The frontend produced `frontend/dist/` with the configured HTTPS API origin. TypeScript checks and lint passed in both application roots. Vite reported dependency comment-annotation warnings from Zod during the successful frontend build.

## 12. Known limitations

The exact Hostinger account version, account grants, network access, production connectivity, HTTPS deployment and hPanel behavior remain unverified. Hostinger's public phpMyAdmin example is `11.8.9-MariaDB-log` and Prisma 7 supports that release line. The installed local Node.js was 24.11.1. The staging and production runtime should use a current security-patched Node.js 24 LTS version. [Hostinger version check](https://www.hostinger.com/support/how-to-check-your-database-version-in-phpmyadmin-at-hostinger/) · [Prisma 7 MariaDB support](https://www.prisma.io/docs/orm/v7/core-concepts/supported-databases/mysql) · [Node.js security releases](https://nodejs.org/en/blog/vulnerability/november-2026-security-releases/)

## 13. External credentials and access

Phase 1 verified a disposable local MariaDB instance. For Hostinger, provision distinct staging and production database credentials and verify the account version with `SELECT VERSION();` through phpMyAdmin. Use hPanel or a secure migration environment for configuration. Google OAuth and a verified email sender enter Phase 2.

## 14. Deployment implications

The deployable artifacts and [Hostinger guide](../deployment.md) are available. Before a hosted launch, verify the configured build roots, Node runtime, port, separate database credentials, actual runtime network path, HTTPS origins and migration grants in hPanel. Run the migration with the controlled migration command. Then test readiness and both browser origins on staging.

## 15. Remaining work

Account-specific MariaDB/version and staging verification remain open. The reference dashboard visual review remains a Phase 4 input. Business workflows and the authentication implementation remain in their approved phases.

## 16. Recommendation for the next phase

Review this foundation and approve Phase 2 when ready to implement registration, login, sessions, verification, reset and Google OAuth. Keep external secrets in per-environment secure configuration.
