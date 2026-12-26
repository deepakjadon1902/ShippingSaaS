# Hostinger deployment plan

Use the [Phase 11 readiness report and staging runbook](phase-reports/phase-11.md) for the current deployment sequence, exact general and tracking cron schedule, and account verification gates. The sections below document earlier phase decisions.

Public documentation reviewed on 18 November 2026. hPanel verification, database connectivity and deployment remain pending.

| Area | Documented behavior and application plan |
| --- | --- |
| Hosting | Business/Unlimited supports managed Node.js web apps, including React and Express. Set up `shipping.brajmart.com` and `api.shipping.brajmart.com` as separate websites and select separate repository roots. Verify entitlement, free slots, Node version/patch, and ownership of the domain and DNS records in the actual account. Use a private GitHub repository and a protected release branch. [Node deployment](https://www.hostinger.com/support/how-to-deploy-a-nodejs-website-in-hostinger/) · [Monorepo roots](https://www.hostinger.com/support/how-to-deploy-monorepos-with-npm-yarn-or-pnpm-on-hostinger/) |
| Frontend | Root `frontend`, npm lockfile, `npm run build`, output `dist`, runtime assets served over HTTPS. Set `VITE_API_BASE_URL=https://shippingsaas.onrender.com` at build time and rebuild when it changes. Configure and verify SPA fallback for valid routes, asset responses and direct navigation to portal URLs. Test prerendered public pages and canonical URLs. [Hostinger environment settings](https://www.hostinger.com/support/how-to-edit-or-add-environment-variables-after-deployment/) · [React deployment and route fallback](https://www.hostinger.com/ca/tutorials/how-to-deploy-react-app/) |
| API | Root `backend`, npm lockfile, Prisma generation before TypeScript build, and a compiled Express entry file. Listen on `process.env.PORT` in hosting. Validate the entry path and assigned port in staging. Supply secrets in hPanel for staging and production. Bound request time, body size and database pool. Log to stdout/stderr and expose liveness and readiness checks. Hostinger documents a 120-second request ceiling and limits on Node app count, processes and persistent workers. [Node hosting limits](https://www.hostinger.com/support/hostinger-node-js-limits-for-web-and-cloud-plans/) |
| Database | Hostinger's managed service is MariaDB under the MySQL label. Confirm `SELECT VERSION()`, host placement, grants, connection limits, collation and TLS from the deployed staging app and phpMyAdmin. Hostinger documents loopback IPv4 and port 3306 for the co-located Node/MySQL configuration. Apply that address only after verifying the actual account and the runtime path. Configure separate databases/users for development, staging and production, with restricted application and migration access if supported. [Database engine](https://www.hostinger.com/support/1583226-which-database-management-system-is-used-at-hostinger/) · [Version check](https://www.hostinger.com/support/how-to-check-your-database-version-in-phpmyadmin-at-hostinger/) · [Connection setup](https://www.hostinger.com/support/connecting-a-hostinger-mysql-database-to-a-node-js-application/) |
| Prisma | Proposed Prisma ORM 7 and the `mysql` datasource. Prisma documents MySQL and MariaDB connectivity in 7. Its newer MySQL support is an early preview and its newer MariaDB package currently lacks a runtime client. Pin the compatible Prisma CLI, generated client and driver adapter versions together and verify native/runtime dependencies on the selected Hostinger Node build. Keep migrations in source and use a dedicated Prisma 7 `migrate deploy` command in the release sequence. [Prisma 7 drivers](https://www.prisma.io/docs/orm/v7/core-concepts/supported-databases/database-drivers) · [Prisma 8 database support](https://www.prisma.io/docs/orm/supported-databases) · [Prisma 7 production migrations](https://docs.prisma.io/docs/cli/migrate/deploy) |

## Cron and reconciliation

| Script | Local business time | Hostinger UTC schedule |
| --- | --- | --- |
| `reconcile-tracking` morning | 09:00 Asia/Kolkata | `30 3 * * *` |
| `reconcile-tracking` evening | 18:00 Asia/Kolkata | `30 12 * * *` |
| `process-jobs` | Proposed every five minutes | `*/5 * * * *` after checking account cadence and quota |
| `process-billing` | Every five minutes | `*/5 * * * *` after checking account cadence and quota |

Use the Node binary, environment file and compiled script paths shown in the staging hPanel deployment. Hostinger documents UTC scheduling, a 30-minute maximum and explicit environment loading for Node cron jobs. Verify command length, task count, minimum supported frequency, stdout/stderr and deployment path stability. Set a shorter app-level deadline and let leases expire safely if a run is interrupted. Run each script manually in staging first and verify a real scheduled run and duplicate-run behavior. [Hostinger Node cron](https://www.hostinger.com/support/how-to-run-cron-jobs-for-node-js-websites-at-hostinger/)

## Release and recovery

1. Build and test both roots from locked dependencies. Build frontend with the correct API host and prepare the compiled backend with generated Prisma client. Stage production-like cookies, TLS and asset fallback. Configure exact CORS origins for the relevant pair of hosts.
2. Before a production migration, capture a current encrypted backup of the database and confirm access to required application encryption keys. Keep dumps in private storage outside web roots. Review migration SQL, starting schema and grants. Apply migrations to an isolated staging copy first. Backward-compatible migrations support rolling back the application independently. Destructive production operations require explicit approval and an available backup.
3. Deploy the compatible API and frontend in order, set up cron and webhooks, and check the browser flow, readiness and queue. Use production smoke checks that avoid live shipment bookings and charges. Enable monitoring of API errors, DB pool, cron run age, jobs, and provider/webhook failures.
4. Rehearse database restoration into an isolated staging destination. Verify table counts, constraints, sample authorization, payments and key decryption. Disable external jobs and sandbox integrations during restored-data validation. For a production restoration, pause mutating traffic, take a fresh backup, assess lost writes and reconcile provider/payment state after recovery. Confirm the acceptable recovery-point and recovery-time objectives with the operator. [Hostinger export over SSH](https://www.hostinger.com/support/4536328-how-to-export-a-database-over-ssh-in-hostinger/) · [Hostinger restore](https://www.hostinger.com/support/how-to-restore-backups-at-hostinger/)

## Phase 1 settings

The approved engine is Hostinger-managed MariaDB. The hPanel documentation uses `11.8.9-MariaDB-log` as an example. Obtain the assigned engine version by running `SELECT VERSION();` in the target account's phpMyAdmin. Prisma ORM 7 supports that version line. Check account-specific grants, runtime network and schema migration in staging before any production rollout. [Hostinger server version check](https://www.hostinger.com/support/how-to-check-your-database-version-in-phpmyadmin-at-hostinger/) · [Prisma 7 MySQL and MariaDB connector](https://www.prisma.io/docs/orm/v7/core-concepts/supported-databases/mysql)

| Setting | Development | Staging and production |
| --- | --- | --- |
| `APP_ENV` | `development` | Set the applicable value explicitly, `staging` or `production`. Run the hosted processes with `NODE_ENV=production`. |
| `HOST` and `PORT` | Defaults `127.0.0.1:5000` | Bind `0.0.0.0` by default and prefer Hostinger's assigned `PORT`, with 3000 as the hosted fallback. Confirm binding in account diagnostics. |
| `ALLOWED_ORIGINS` | Exact Vite origins, comma-separated | Exact HTTPS frontend origin for that environment. Use `https://shipping.brajmart.com` in production. |
| `DATABASE_URL` | Dedicated MariaDB development credentials | Dedicated credentials per environment. Use `mysql://` and percent-encode credentials. Confirm same-host `127.0.0.1:3306` in hPanel. Every non-loopback database URL requires `sslaccept=strict`; `sslcert` is optional and, when supplied, must identify a trusted server CA bundle. |
| `MIGRATION_DATABASE_URL` | Optional separate migration user | Set only in the secure migration environment when the database supports separate migration grants. It takes precedence for Prisma CLI. |
| `SHADOW_DATABASE_URL` | Optional dedicated dev shadow schema for `prisma migrate dev` | Keep unset in staging and production. Committed staging/production migrations use `prisma migrate deploy`. |
| `DB_CONNECTION_LIMIT` | Use `1` when development points at a shared remote Hostinger database; the parser default remains four for an isolated local MariaDB | Use a small value per process, normally `1`–`2` on a shared Hostinger plan. The Prisma MariaDB adapter keeps a fixed reused pool; do not create a client per request or run duplicate backend processes. |
| `VITE_API_BASE_URL` | Prefer relative requests via the Vite proxy | Set the exact HTTPS API origin before building. Production is `https://shippingsaas.onrender.com`. Values prefixed `VITE_` are public. |

### Hostinger staging database TLS verification

On 7 December 2026, a credential-free external inspection of `srv664.hstgr.io:3306` completed a MySQL SSLRequest/STARTTLS upgrade. Node.js used `rejectUnauthorized: true` with no custom CA and reported authorization success and hostname success for `srv664.hstgr.io`. The endpoint presented `CN=*.hstgr.io` with SANs `*.hstgr.io` and `hstgr.io`, issued by Let's Encrypt `YE1`; the negotiated protocol was TLS 1.3 with `TLS_AES_256_GCM_SHA384`. No username, password, authentication or SQL was used.

The runtime therefore enables strict TLS for every non-loopback `DATABASE_URL` with `sslaccept=strict`. `sslcert` is optional: when omitted, MariaDB Connector uses Node's default trusted CA store; when supplied, the file is read as a trusted server CA bundle and passed as `ssl.ca`. In both cases certificate and hostname verification remain enabled. This inspection is certificate-only evidence; authenticated database access, grants, schema state and the Hostinger MariaDB version remain separate staging checks.

The backend creates one PrismaMariaDb pool for the process and keeps a fixed pool (`minimumIdle` equals `DB_CONNECTION_LIMIT`, `idleTimeout=0`) so normal requests reuse established sessions. This reduces connection churn but does not remove Hostinger account quotas. Keep local, staging and production on separate database users and run one backend instance per environment.

Deploy the backend from its own root with entry `dist/server.js`. Use the lockfile and include dev dependencies in the build/migration environment so Prisma CLI and TypeScript are available. Run `npm run build` there. The runtime uses compiled JavaScript and production dependencies. Before starting the release, run `npm run db:migrate:deploy` in a controlled shell with the target's migration credentials. Run `npm run db:migrate:status` to confirm history. Keep migrations out of the normal Express startup. The frontend build is `npm run build` from its own root and serves `dist/`.

Stage both HTTPS sites, check `/api/v1/health/live`, `/api/v1/health/ready`, browser CORS and SPA fallback. Verify TLS termination, HSTS, valid/invalid origins, process restart, and log correlation.

## Phase 2 authentication settings

Set `AUTH_SECRET` and `AUTH_FRONTEND_ORIGIN` for each hosted environment. Configure the verified proxy trust settings when verified in hPanel. Supply the Google and Resend settings independently when those features are approved for that environment. Keep all authentication credentials in the backend environment. Run the additive Prisma auth migration before starting the new backend. Run the HTTPS sign-in, verification, reset, session revocation and Google callback smoke checks on staging. Inspect the cookie attributes and verify that the infrastructure omits auth query strings from access logs. See [authentication configuration](authentication.md).

Successful password and Google sign-ins are limited to 10 per account per UTC calendar day for both tenant users and platform administrators. Normal requests made by an already-authenticated session are not counted. The 11th sign-in is rejected with `DAILY_LOGIN_LIMIT` until the next UTC day; this application policy is separate from Hostinger's database connection quota.

## Phase 3 tenant authorization

Apply the additive Phase 3 migration before starting the new backend. Existing sessions retain their authentication data and start with a null active business. Phase 3 adds no environment keys. Verify tenant switching with isolated staging users and provision platform roles through a controlled shell using the compiled CLI. See [tenancy and platform access](tenancy.md).

## Phase 4 public and portal routing

The frontend production build emits prerendered public pages, `sitemap.xml`, and a `spa.html` entry with a noindex directive. Serve existing files and public route directories directly. Rewrite unmatched application URLs to `spa.html` so protected routes and sign-in flows can load on refresh. The build includes an Apache-compatible `.htaccess` for static roots that support it. Configure equivalent fallback routing in the selected Hostinger mode if required. Verify directly opening `/features`, `/app/team`, `/admin/audit`, and `/status` in staging. Check that both portal redirects use the real API and that the site origin is correct in the canonical URLs and sitemap. Phase 4 adds no environment keys or database migrations.

## Phase 5 onboarding

Apply the additive onboarding migration before starting the backend that expects readiness marker 4. The migration seeds only the proposed internal plans and disabled provider identities. Verify a pending business, a separate super-admin reviewer and a summary-only support account in staging. Keep provider verification and commercial approval outside this phase. No new environment keys are required.

Use a security-patched Node.js 24 LTS release that matches the verified Hostinger runtime. The installed development version is older than the Node.js 24.22.3 November security release. Confirm the current patch in hPanel and upgrade the local/CI runtime before using it to serve untrusted requests. [Hostinger runtime selection](https://www.hostinger.com/support/how-to-select-the-node-js-version-for-your-application/) · [Node.js November security release](https://nodejs.org/en/blog/vulnerability/november-2026-security-releases/)

## Phase 6 billing

1. Apply the billing migration and verify readiness marker 5 before deploying. Keep Cashfree settings in the backend and cron environment. Configure staging with Cashfree Sandbox credentials and webhook configuration. Production uses Cashfree Production only after commercial, legal and accounting approval. Keep plan checkout disabled until prices and configuration are approved.
2. Configure Cashfree hosted checkout in the Cashfree Merchant Dashboard. Register the environment's HTTPS endpoint `/api/v1/webhooks/cashfree`, preserve the original JSON bytes through the proxy, and configure `CASHFREE_RETURN_URL` to return to the billing page. Verify HTTPS and the deployed CSP allows the Cashfree SDK. Check that request and provider logs omit credentials, payment bodies and signatures. [Cashfree hosted checkout](https://www.cashfree.com/docs/payments/online/web/redirect) · [Cashfree webhook signature](https://www.cashfree.com/docs/api-reference/payments/latest/webhooks/signature-verification)
3. Run `node --env-file=<private-env-path> <deployed-backend-path>/dist/scripts/process-billing.js` with Node.js 24 in staging. Schedule it at the supported UTC cadence. Verify the failed-job admin view and overlapping invocation behavior. [Hostinger Node.js Cron Jobs](https://www.hostinger.com/support/how-to-run-cron-jobs-for-node-js-websites-at-hostinger/)
4. In an isolated staging business, use Cashfree Sandbox. Exercise decline, close and resume, payment confirmation with the worker briefly paused, duplicate delivery, and reconciliation without the browser callback. Resume the worker and verify one paid term and invoice. Compare the order/payment IDs in the Cashfree dashboard before recording sandbox verification. [Cashfree create order](https://www.cashfree.com/docs/api-reference/payments/latest/orders/create-order)

See the [Phase 6 report](phase-reports/phase-6.md) for environment names, transitions and release gaps.

## Phase 7 orders and imports

Apply the additive order migration before deploying the backend that requires readiness marker 6. The existing scheduled `dist/scripts/process-billing.js` now processes order imports as well. Keep its UTC cadence and verify overlapping runs in staging using the same compiled entry. The script is also available as `npm run jobs:process` from `backend`. The optional backend import limits are `ORDER_IMPORT_MAX_BYTES` and `ORDER_IMPORT_MAX_ROWS`. Confirm the host's HTTPS ingress accepts the configured compressed upload size and omits query strings and request bodies from access logs. Run template download, preview, confirmation, a larger import and failed-row download with dedicated staging users after approval. See the [Phase 7 report](phase-reports/phase-7.md).

## Phase 8 courier shipments

Apply the additive shipment migration and verify readiness marker 7 before deployment. The existing shared MariaDB job entry handles courier operations, lookup, expired quotes and supported account health checks. Keep the same UTC cron cadence and confirm overlapping workers in staging. Supply the dedicated credential vault key and version only through the backend and cron environments. Configure the approved provider adapter and registered warehouse in sandbox first. Keep provider environments separate and approve HTTPS egress endpoints against the provider's contract. Verify a sandbox rate, a booking with a confirmed AWB, lookup after an ambiguous result, and any supported pickup or cancellation. See the [Phase 8 report](phase-reports/phase-8.md).
