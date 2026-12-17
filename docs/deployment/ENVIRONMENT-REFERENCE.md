# Environment reference

Status date: 2026-12-07. This is a safe reference only; it contains no credentials. Values in `*.example` files are placeholders.

## Application variables

| Name | Component | Required | Development | Staging / production | Secret | Validation |
| --- | --- | --- | --- | --- | --- | --- |
| `APP_ENV` | API and worker | Yes | `development` | Explicitly `staging` or `production` | No | Zod enum; hosted profiles are fail-closed |
| `NODE_ENV` | API and worker | Recommended | Omit or `development` | `production` | No | `production` requires a hosted `APP_ENV` |
| `HOST` / `PORT` | API | Optional | `127.0.0.1:5000` | Assigned host port, normally `0.0.0.0` | No | Port is 1-65535; hosted default is 3000 |
| `ALLOWED_ORIGINS` | API CORS/CSRF | Yes when hosted | `http://localhost:8080,http://127.0.0.1:8080` | Exact HTTPS frontend origin(s) | No | Exact URL parsing; no loopback in hosted mode |
| `LOG_LEVEL` | API/worker logger | Optional | `info` | `info` or stricter | No | Enum; never use logs as a secret store |
| `DATABASE_URL` | API, worker, Prisma | Yes for DB-backed runtime | Isolated MariaDB URL | Isolated staging/production URL | Yes | `mysql://`, credentials, database; every non-loopback URL requires `sslaccept=strict`; optional `sslcert` is a trusted server CA bundle |
| `MIGRATION_DATABASE_URL` | Prisma CLI | Optional | Separate migration identity | Secure migration-only identity where supported | Yes | Takes precedence over `DATABASE_URL` in `prisma.config.ts` |
| `SHADOW_DATABASE_URL` | Prisma dev CLI | Optional | Dedicated shadow schema | Must be unset | Yes | Never use a staging/production schema as a shadow database |
| `DB_CONNECTION_LIMIT` | Prisma MariaDB adapter | Optional | `4` baseline | Set from measured account quota | No | Integer 1-20 |
| `AUTH_SECRET` | Session signing | Optional locally; required hosted | Omitted generates an ephemeral test/dev secret | 64 hex characters, unique per environment | Yes | Hosted startup rejects blank/invalid values |
| `AUTH_FRONTEND_ORIGIN` | Auth cookies/redirects | Optional locally | Local approved origin | Exact member of `ALLOWED_ORIGINS` | No | Must match the allowlist |
| `AUTH_TRUSTED_PROXIES` | Proxy-aware auth | Optional | Empty | Only verified proxy IP/CIDR values | No | IP/CIDR parser; do not guess proxy ranges |
| `AUTH_SESSION_TTL_MINUTES` | Auth | Optional | 10080 max | Explicit policy value | No | Integer 1-43200 |
| `AUTH_SESSION_IDLE_MINUTES` | Auth | Optional | 60 max | Explicit policy value | No | Integer 1-43200 and capped by absolute TTL |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` | Optional OAuth | Optional, all together | Empty unless locally configured | Staging test client only until separately approved | Client secret is secret | All-or-none; exact HTTPS callback |
| `RESEND_API_KEY`, `AUTH_MAIL_FROM` | Optional email worker | Optional, all together | Empty | Staging sender/domain only until separately approved | API key is secret | All-or-none; sender must be valid email |
| `NOTIFICATION_WEBHOOK_SECRET` | Notification webhook | Optional | Empty | Private HMAC secret when enabled | Yes | Supplied only to the API environment |
| `RAZORPAY_MODE`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `RAZORPAY_PREVIOUS_WEBHOOK_SECRET`, `RAZORPAY_ACCOUNT_ID` | Billing | Optional, complete set when enabled | Empty | Test mode only until separately approved | Keys/secrets are secret | Provider parser requires a compatible set |
| `RAZORPAY_LIVE_ENABLED` | Billing safety gate | Yes by policy | `false` | Keep `false` until separate approval | No | Live activation is explicit |
| `ORDER_IMPORT_MAX_BYTES`, `ORDER_IMPORT_MAX_ROWS` | XLSX imports | Optional | Application defaults | Set from verified ingress/memory budget | No | Positive bounded limits |
| `COURIER_ENCRYPTION_KEY_ID`, `COURIER_ENCRYPTION_KEY`, `COURIER_PREVIOUS_KEY_ID`, `COURIER_PREVIOUS_KEY` | Courier vault | Optional until provider authorization | Empty | Separate current/previous 32-byte hex keys | Yes | Key IDs and keys are validated together |
| `LABEL_ENCRYPTION_KEY_ID`, `LABEL_ENCRYPTION_KEY`, `LABEL_PREVIOUS_KEY_ID`, `LABEL_PREVIOUS_KEY` | Label vault | Optional until label storage enabled | Empty | Separate current/previous 32-byte hex keys | Yes | Key IDs and keys are validated together |
| `WORKER_ID` | Finite worker | Optional | Process-derived value | Stable unique worker identity | No | Used for claim/lease evidence |

## Frontend and test-only variables

| Name | Component | Required | Safe use | Secret | Validation |
| --- | --- | --- | --- | --- | --- |
| `VITE_API_BASE_URL` | Vite build | Required for hosted builds | Public API origin only, e.g. `https://api.shipping.brajmart.com` | No | Hosted build rejects loopback, path, query, credentials and non-HTTPS origins |
| `DEV_API_TARGET` | Vite dev proxy | Optional | `http://127.0.0.1:5000` | Local HTTP API origin | No | Exact HTTP(S) origin |
| `DEV_PORT` | Vite dev server | Optional | `8080` | Local TCP port | No | Integer 1-65535 |
| `TEST_DATABASE_URL` | Browser/integration tests | Test-only | Isolated synthetic MariaDB schema | Yes | Never use production |
| `BILLING_BROWSER_FIXTURE`, `COURIER_BROWSER_FIXTURE`, `TRACKING_BROWSER_FIXTURE`, `LABEL_BROWSER_FIXTURE` | Browser fixtures | Test-only | Set to `1` only for local fixture runs | No | Fixture gates cannot authorize live integrations |
| `PLAYWRIGHT_CHANNEL` | Browser tests | Test-only | Local Chromium channel selection | No | Test runner setting |
| `LABEL_PDF_REVIEW` | Local PDF tooling | Test-only | Local review toggle | No | Not read by hosted runtime |

## Rules

- Keep real values in private process-manager, hPanel, CI-secret or ignored local `.env` storage. Never put them in chat, reports, frontend source or Git.
- The frontend receives only public `VITE_API_BASE_URL`; database, auth, courier, payment, mail and encryption values stay in the backend/worker environment.
- Use separate development, staging and production databases, users, cookies, auth secrets and encryption key versions.
- For every non-loopback database URL, set `sslaccept=strict`. `sslcert` is optional; without it Node's default trusted CA store is used, and with it the verified CA bundle is passed to MariaDB Connector. Certificate and hostname verification are always enabled.
- Run `npm run db:migrate:deploy` from a controlled migration environment; normal API startup does not migrate.
