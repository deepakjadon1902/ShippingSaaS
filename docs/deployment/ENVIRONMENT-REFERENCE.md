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
| `DB_CONNECTION_LIMIT` | Prisma MariaDB adapter | Optional | `1` when using a shared remote database; `4` remains the isolated-local baseline | Usually `1`–`2` per process on a shared Hostinger plan | No | Integer 1-20; the pool is fixed and reused |
| `FREE_CHECKOUTS_ENABLED` | API only | Optional | `false`; set to `true` only for an isolated loopback development/test database | `false` | No | Development/test smoke-test switch for zero-price plans; hosted and non-loopback databases cannot enable it |
| `AUTH_SECRET` | Session signing | Optional locally; required hosted | Omitted generates an ephemeral test/dev secret | 64 hex characters, unique per environment | Yes | Hosted startup rejects blank/invalid values |
| `AUTH_FRONTEND_ORIGIN` | Auth cookies/redirects | Optional locally | Local approved origin | Exact member of `ALLOWED_ORIGINS` | No | Must match the allowlist |
| `AUTH_TRUSTED_PROXIES` | Proxy-aware auth | Optional | Empty | Only verified proxy IP/CIDR values | No | IP/CIDR parser; do not guess proxy ranges |
| `AUTH_SESSION_TTL_MINUTES` | Auth | Optional | 10080 max | Explicit policy value | No | Integer 1-43200 |
| `AUTH_SESSION_IDLE_MINUTES` | Auth | Optional | 60 max | Explicit policy value | No | Integer 1-43200 and capped by absolute TTL |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` | Optional OAuth | Optional, all together | Empty unless locally configured | Staging test client only until separately approved | Client secret is secret | All-or-none; exact callback URLs separated by commas; local HTTP loopback and hosted HTTPS are selected by `APP_ENV` |
| `RESEND_API_KEY`, `AUTH_MAIL_FROM` | Optional email worker | Optional, all together | Empty | Staging sender/domain only until separately approved | API key is secret | All-or-none; sender must be valid email |
| `NOTIFICATION_WEBHOOK_SECRET` | Notification webhook | Optional | Empty | Private HMAC secret when enabled | Yes | Supplied only to the API environment |
| `CASHFREE_MODE`, `CASHFREE_CLIENT_ID` (or `CASHFREE_APP_ID`), `CASHFREE_CLIENT_SECRET` (or `CASHFREE_SECRET_KEY`), `CASHFREE_WEBHOOK_SECRET`, `CASHFREE_PREVIOUS_WEBHOOK_SECRET`, `CASHFREE_API_VERSION`, `CASHFREE_RETURN_URL` | Billing | Optional, complete set when enabled | Empty; API version defaults to `2026-01-01` | Sandbox by default; production requires the live safety gate | Client ID and secrets are secret; return URL is public configuration | Provider parser requires a compatible set. Cashfree signs webhooks with the client secret unless a separate webhook secret is supplied. |
| `CASHFREE_LIVE_ENABLED` | Billing safety gate | Yes by policy | `false` | Keep `false` until production Cashfree credentials and webhook are verified | No | Production activation is explicit and requires `CASHFREE_MODE=production` |
| `ORDER_IMPORT_MAX_BYTES`, `ORDER_IMPORT_MAX_ROWS` | XLSX imports | Optional | Application defaults | Set from verified ingress/memory budget | No | Positive bounded limits |
| `COURIER_ENCRYPTION_KEY_ID`, `COURIER_ENCRYPTION_KEY`, `COURIER_PREVIOUS_KEY_ID`, `COURIER_PREVIOUS_KEY` | Courier vault | Optional until provider authorization | Empty | Separate current/previous 32-byte hex keys | Yes | Key IDs and keys are validated together |
| `TRACKCOURIER_API_KEY` | Backend-only normalized tracking | Optional | Empty; enables TrackCourier-backed `trackcourier`, `india-post`, `shree-maruti`, `dtdc`, and `blue-dart` polling in sandbox | Yes | Printable API key; never expose it to Vite or store it in a tenant credential row |
| `LABEL_ENCRYPTION_KEY_ID`, `LABEL_ENCRYPTION_KEY`, `LABEL_PREVIOUS_KEY_ID`, `LABEL_PREVIOUS_KEY` | Label vault | Optional until label storage enabled | Empty | Separate current/previous 32-byte hex keys | Yes | Key IDs and keys are validated together |
| `DOCUMENT_ENCRYPTION_KEY_ID`, `DOCUMENT_ENCRYPTION_KEY`, `DOCUMENT_PREVIOUS_KEY_ID`, `DOCUMENT_PREVIOUS_KEY` | Private legal-document vault | Required before legal uploads are enabled | Empty | Separate current/previous 32-byte hex keys | Yes | AES-256-GCM key IDs and keys are validated together; never reuse label keys |
| `IMAGEKIT_URL_ENDPOINT`, `IMAGEKIT_PUBLIC_KEY`, `IMAGEKIT_PRIVATE_KEY` | Private tenant logo delivery | Optional; logo upload returns 503 until the private key is configured | `https://ik.imagekit.io/6ltvjfk14k` plus private key in local secret storage | Set the same endpoint and secrets in Render | Private key is secret; public key is not | The API uses the private key server-side, stores logo paths only, and returns short-lived signed WebP URLs. Legal documents remain in the encrypted document vault. |
| `WORKER_ID` | Finite worker | Optional | Process-derived value | Stable unique worker identity | No | Used for claim/lease evidence |

Live courier polling remains fail-closed until the corresponding provider has verified live-account evidence in the backend provider catalog. A sandbox API key alone never enables production calls. Delhivery direct polling uses the encrypted per-tenant token configured by an authorized platform administrator; TrackCourier-backed India Post/Shree Maruti polling uses only the backend `TRACKCOURIER_API_KEY`.

## Frontend and test-only variables

| Name | Component | Required | Safe use | Secret | Validation |
| --- | --- | --- | --- | --- | --- |
| `VITE_API_BASE_URL` | Vite build | Required for hosted builds | Public API origin only, e.g. `https://shippingsaas.onrender.com` | No | Hosted build rejects loopback, path, query, credentials and non-HTTPS origins |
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
