# Phase 11 — Production readiness and Hostinger staging preparation

## 1. Executive verdict

**READY FOR STAGING** · 24 November 2026

**STAGING NOT VERIFIED.** The frontend, compiled API, worker, and migration chain were exercised locally against isolated MariaDB fixtures. The proposed public hostnames returned NXDOMAIN. An authenticated hPanel session and a dedicated hosted staging database could not be verified. Hosting, DNS, TLS, cron, private label persistence, provider enablement, and production release require the evidence below. Production systems and provider accounts were untouched.

The status labels in this report refer to the environment named in each row. `VERIFIED` means directly tested or observed. `PARTIALLY VERIFIED` means public documentation or a local equivalent is available and the hosted result is outstanding. `NOT VERIFIED` means evidence is unavailable. `BLOCKED` identifies an operation with a missing prerequisite. `NOT APPLICABLE` means the release does not use the capability.

## 2. Git and change traceability

- Workspace discovery found no prior Git metadata. After checking ignore rules and scanning the candidate files and staged index, Phase 11 created local branch `main` and baseline `d12d1246cc005314f1efa2754cc0ec1f69a2b523` for the reviewed Phase 0–10 implementation. The 211-file scan flagged seven documented local placeholders and found no unresolved matches. The scan was pattern-based and reported only filenames, lines and categories.
- Ignored paths cover real `.env` and `.env.*`, `.local/` with credentials and isolated MariaDB schemas, private keys and certificates, uploads, PDF and ZIP output, spreadsheets and dumps, logs, node modules, build output and browser traces. Reviewed templates and the Prisma migration SQL are included. The ignore-rule probe covered 14 excluded and five included sample paths.
- `main` has no configured remote. Phase 11 has 24 modified paths and eight new worktree entries covering configuration, the worker migration, readiness and worker tests, the frontend build and routing, and this runbook. Review them before staging or selecting artifacts for a hosted release. The environment used per-command `git -c 'safe.directory=F:/Shipping Saas'` because Git reported different Windows ownership across execution identities.
- Manually review any new private file before force-adding it, the runtime and migration account grants, and the exact staging domain, key and provider settings in hPanel. Keep those values out of version control.

## 3. Architecture and environment audit

| Environment | Configuration and controls |
| --- | --- |
| Development | Independent `frontend` and `backend` roots. Vite proxies `/api` to local Express. Backend development uses `.env.example` as its template and a loopback MariaDB database. |
| Test | Suites use a disposable loopback schema ending in `_test`, in-memory email, fake provider contracts and dedicated test keys. Chrome and the API regression suites used different databases. |
| Staging | Each root has `.env.staging.example`. API and jobs run with `APP_ENV=staging` and `NODE_ENV=production`, using a single exact frontend origin in the sample, independent secrets and a dedicated staging database. Use a separate migration account. The frontend build publishes to `dist-staging` with robots disallow, `noindex` metadata and no sitemap. Add authenticated staging access at ingress. |
| Production template | Each root has `.env.production.example`. Build the frontend with the approved HTTPS API origin and deploy `dist`. Provision secrets via private hPanel settings. Keep `RAZORPAY_LIVE_ENABLED=false` until a separate approval. |

`DATABASE_URL`, `AUTH_SECRET` and a nonempty `ALLOWED_ORIGINS` are required for hosted startup. Generate 32 random bytes for `AUTH_SECRET` and provide the 64-character hexadecimal encoding privately. Set `AUTH_FRONTEND_ORIGIN` explicitly to the intended allowlisted origin. The application can derive it from the first approved origin when omitted. Use platform `PORT` and `HOST=0.0.0.0`. Set a small `DB_CONNECTION_LIMIT` per process, then adjust it from measured quota and load. `MIGRATION_DATABASE_URL` is for Prisma CLI where separate DDL privileges are needed. `AUTH_TRUSTED_PROXIES` depends on observed proxy/network behavior. Google OAuth, Resend, Razorpay keys, courier vault and label vault settings are separate optional groups. For production email-dependent flows, supply the approved sender configuration before onboarding. Secrets, key IDs and account-specific settings belong in the backend environment only. [Backend variables](../../backend/.env.example) · [Frontend variables](../../frontend/.env.example)

The Vite build explicitly publishes only `VITE_API_BASE_URL`. Hosted API base and frontend/CORS settings require an HTTPS origin and reject loopback and credentials embedded in the URL. No backend or unknown `VITE_` canary appeared in production assets. Startup checks rejected missing and invalid production secrets with a sanitized failure. API calls carry credentials to the configured API and attach CSRF data from the session flow.

## 4. Hostinger capability matrix

Public documentation was reviewed on 24 November 2026. Business is an existing plan name and the public plan table also lists current Unlimited limits. Account generation, website slots and quotas require hPanel evidence. Access to the authenticated account is `NOT VERIFIED`. A browser inventory could not be opened in this session.

| Capability | Status | Public or local evidence and staging confirmation |
| --- | --- | --- |
| Node.js Web Apps, React, Express and Node 24 | PARTIALLY VERIFIED | Hostinger documents managed applications on Business/Unlimited and a Node 24 option. Confirm the account has two usable sites or a static frontend site and an API app, then record the installed Node version and test the native Argon2 build. [Hostinger Node deployment](https://www.hostinger.com/support/how-to-deploy-a-node-js-website-in-hostinger/) |
| Project root, build, entry, port, environment | PARTIALLY VERIFIED | Public setup exposes separate monorepo roots, build configuration, entry file and environment values. Confirm `frontend`/`backend`, compiled entry `dist/server.js`, assigned `PORT` and working directory with an actual managed launch. [Hostinger Node deployment](https://www.hostinger.com/support/how-to-deploy-a-node-js-website-in-hostinger/) · [Monorepo configuration](https://www.hostinger.com/support/how-to-deploy-monorepos-with-npm-yarn-or-pnpm-on-hostinger/) |
| Routing, certificates, redirects and caching | NOT VERIFIED | Both proposed hostnames returned NXDOMAIN in a local recursive A/AAAA/CNAME query. Confirm hPanel site assignment, frontend rule support, Express routing and certificates on the separate staging hostnames. |
| Managed MariaDB, network placement, grants and TLS | PARTIALLY VERIFIED | Prisma documents MariaDB support. Actual database version, host, port, account-prefixed name, TLS policy and grants are unknown. Verify the dedicated staging database in phpMyAdmin, then from the API app and cron environment. [Hostinger version check](https://www.hostinger.com/support/how-to-check-your-database-version-in-phpmyadmin-at-hostinger/) · [Prisma supported databases](https://docs.prisma.io/docs/orm/reference/supported-databases) |
| Scheduled Node jobs and SSH | PARTIALLY VERIFIED | Hostinger documents UTC cron, explicit environment loading, a 255-character command limit and 30-minute execution limit. Confirm SSH entitlement, actual working directories, UTC clock, minimum interval, free cron slots, execution duration and output access. [Hostinger Node cron](https://www.hostinger.com/support/how-to-run-cron-jobs-for-node-js-websites-at-hostinger/) |
| Persistent custom worker, process manager, arbitrary ports | NOT APPLICABLE | The published model uses a managed HTTP process and limits persistent background processes. Use two finite cron entries. No custom daemon or inbound worker port is assumed. [Hostinger Node limits](https://www.hostinger.com/support/hostinger-node-js-limits-for-web-and-cloud-plans/) |
| Writable paths and deployment persistence | NOT VERIFIED | MariaDB stores private labels. Verify app and cron can access a private deployment or wrapper directory and that logs, env settings and label content survive a deployment. Keep sensitive files outside web roots. |
| Disk, database quota, packet size and backup | PARTIALLY VERIFIED | The public plan table lists quotas and a 16 MB database packet limit for current plans. Confirm the assigned plan, disk, database and connection quotas, backup frequency, retention, ACL and restore to a separate database. [Plan parameters](https://www.hostinger.com/support/6976044-parameters-and-limits-of-hosting-plans-in-hostinger/) · [Backup restoration](https://www.hostinger.com/support/how-to-restore-backups-at-hostinger/) |
| Ingress request size and execution ceiling | PARTIALLY VERIFIED | Hostinger publishes a 120-second Node request ceiling. Confirm the actual maximum request body, proxy timeout, routing, upload behavior, and response delivery for PDF/ZIP on staging. [Hostinger Node limits](https://www.hostinger.com/support/hostinger-node-js-limits-for-web-and-cloud-plans/) |
| Outbound HTTPS | NOT VERIFIED | Check approved test hosts, validation of TLS and timeouts from the managed API and cron. Use staging test credentials only. No provider traffic was sent from this workspace. |

## 5. Frontend deployment readiness

1. In verified staging, export `VITE_API_BASE_URL` for the staging API origin. From `frontend`, use Node 24, `npm ci`, then `npm run build:staging`. Deploy the **contents** of `dist-staging`, including `.htaccess`, to the staging frontend site root. Use the documented static site path or hPanel build output `dist-staging`. For a separate production release use `npm run build`, output `dist`, and the approved production API origin.
2. Verify prerendered marketing URLs, `robots.txt`, staging `noindex`, missing asset and frontend `/api` 404 responses. Verify `/app/...` and `/platform/...` return `spa.html` on direct navigation and refresh. Existing asset files must have the correct MIME types. If hPanel does not honor `.htaccess`, configure equivalent routing and headers on the frontend ingress before promoting.
3. Verify cache headers with the HTTPS host. The included rules revalidate HTML and use immutable caching for fingerprinted Vite assets where the hosting modules apply. Use atomic or versioned publication, preserve assets referenced by the previous HTML, and invalidate cached HTML on switch to a new build. Retest deep links after invalidation.
4. Run login, logout, redirects, anonymous and expired sessions, permissioned client/platform pages, branded marketing pages and unavailable states in Chrome. Use browser developer tools to confirm exact API origin, credentialed Fetch, CSRF for mutations and absence of source maps or secrets. The route boundaries lazy-load portal modules and a root error boundary handles uncaught rendering failures.

Chrome tested app routing locally. Hostinger route rewrites, cache invalidation, headers and cross-subdomain browser cookies are `NOT VERIFIED`.

## 6. Backend deployment readiness

Configure the managed Express app root as `backend`, the build as `npm ci` and `npm run build`, and the start as `npm start` or entry point `dist/server.js`, according to the verified hPanel UI. `package.json` uses ESM and Node 24. The build generates Prisma Client before TypeScript emits `dist`. Build-stage packages include Prisma CLI and TypeScript. Use the lockfile for install and keep the compiled output and its runtime dependencies together. Verify listener binding to the assigned platform port after deploy.

| Route under `/api/v1` | Meaning |
| --- | --- |
| `GET /health/live` | Keeps the process liveness check independent of MariaDB. |
| `GET /health/ready` | Returns `200` when MariaDB and marker 10 are readable. Returns `503 DATABASE_UNAVAILABLE` for inaccessible DB or a timed-out probe, and `503 SCHEMA_NOT_READY` for a missing current schema. |
| `GET /health/worker?queue=general` | Independent scheduler check. `200` means a pass has finished in the last 15 minutes. `503 WORKER_UNAVAILABLE` covers absent or stale heartbeat and unreadable state. |
| `GET /health/worker?queue=tracking` | Same gate with a 16-hour freshness window for the two daily runs. |

Health payloads omit infrastructure details. The worker heartbeat does not imply all jobs succeeded. Inspect queue age, failed jobs and sanitized completion counts separately. The API applies Helmet, exact credentialed CORS, Zod validation, route-level auth and CSRF, bounded body parsers and persistent auth throttles. Error handling generates a correlation ID and sanitized JSON, including for failed origins and missing routes. The HTTP server uses a 35-second socket idle limit and a bounded shutdown that stops accepting connections and closes Prisma. Check actual hPanel forwarding, body and upstream timeout limits in staging.

## 7. MariaDB compatibility and migration findings

- Local MariaDB `11.8.9-MariaDB` and `max_allowed_packet=16777216` were observed. Prisma ORM and Client `7.10.1`, provider `mysql`, and `@prisma/adapter-mariadb` validated, generated, connected and applied ten migrations to an empty schema. The hosted MariaDB version and compatibility remain `NOT VERIFIED`. phpMyAdmin is the account inspection interface. [Prisma MySQL/MariaDB connector](https://www.prisma.io/docs/orm/v7/core-concepts/supported-databases/mysql) · [Hostinger version check](https://www.hostinger.com/support/how-to-check-your-database-version-in-phpmyadmin-at-hostinger/)
- The ordered changes introduce the database baseline, authentication, tenancy, onboarding, billing, orders and imports, shipments, tracking, labels, then worker heartbeats. The chain adds tables, indexes, foreign keys, columns, expanded job enums and markers. There is no `DROP`, `TRUNCATE` or `DELETE FROM` in the migration files. The historical files were preserved. New [worker migration](../../backend/prisma/migrations/20261124110000_worker_readiness/migration.sql) adds `worker_heartbeats` and marker 10.
- Rollback and foreign-key enforcement passed against the real schema on the local server. Tenant authorization and cross-tenant identifier access were exercised in integrations. Local representative `EXPLAIN` used `merchant_orders_tenant_id_state_created_at_id_idx` for scoped orders, `billing_jobs_state_run_at_id_idx` for ready job selection, and `shipping_labels_tenant_id_created_at_id_idx` for scoped labels. This is index selection on small synthetic tables. Review broader OR-claim and operational queries at staging volumes.
- Historical `ALTER TABLE` statements for columns, constraints and enum expansion can acquire metadata locks or rebuild tables depending on account version, table sizes and active transactions. DDL is not a single reversible transaction. Collect times and lock behavior on staging, verify counts and backups before a filled-schema upgrade, and retain the previous application build. Pause the rollout on an unexpected lock, incompatible schema, failed migration or unapproved target. Use reviewed migrations and `prisma migrate deploy`.

**Connection gate.** Before any hosted database operation, establish exact host, port and name, staging ownership, empty or explicitly authorized disposable contents, separation from production, account TLS and certificate policy, least-privilege grants and recoverable backup. Run `SELECT VERSION(), @@max_allowed_packet, @@max_connections`, inspect collation and database grants privately, and test application and cron connections. Proceed with CLI using a dedicated scoped migration identity after the gate passes. Use only DML grants needed by the application and reserve DDL for the migration account. The hosted application requires CA-validated TLS for a non-loopback database host via `sslcert` and `sslaccept=strict`. Confirm the approved TLS settings and certificate path in both the API and CLI environments. Hosted connection and migration are `BLOCKED` on account and isolated-target evidence.

## 8. Private label storage

`shipping_label_assets` stores the binary PDF and encrypted source filename in MariaDB. The `LabelVault` uses AES-256-GCM, a fresh 96-bit random IV, authenticated tag verification and associated data binding the asset to its tenant, label and key version. API and worker share the environment-scoped current vault key and may accept a previous key during rotation. Test with two key versions before changing the live key and retain old keys until their encrypted assets and restorable backups have expired or been re-encrypted by a separately reviewed operation.

Downloads require session authorization and scoped tenant, shipment, label and asset checks. The API verifies state, expiry, type and size and serves application-generated filenames with `no-store`. PDF and ZIP responses are generated or decrypted in memory, with no static file paths or persistent temp files. Per-label PDF limit is 512 KiB and official PDFs are capped at eight pages. Labels expire after 30 days or earlier provider expiry and the general worker purges expired assets. Local tests exercised cross-tenant requests, filenames/identifiers, integrity failure, expiry, controlled storage failures, ZIP ordering and downloads. The local restore drill contained no label asset rows.

Hosted private storage is `NOT VERIFIED`. Verify database quota and packet size, retention and backup access, and perform a synthetic tenant label download before and after a managed reboot/redeploy. Restore a backup containing an encrypted label into another isolated schema, start a compatible API with the corresponding test key and compare the bytes. Repeat authorization using a second tenant. Release use of hosted labels is blocked until this drill succeeds. [Phase 10 storage and PDF tests](phase-10.md)

## 9. Finite jobs and cron

Use the deployed backend directory, runtime environment, and actual Node path confirmed in hPanel. For Node 24 on hPanel, use one private wrapper with deployment-specific absolute values for `BACKEND_DIR`, `NODE_BIN` and `ENV_FILE`. Store the environment outside any public root with owner-only permissions and `APP_ENV=staging`, `NODE_ENV=production`, the staging DB URL, correct origin and approved optional staging keys. An example wrapper, invoked with a single queue flag, is:

```sh
#!/bin/sh
set -eu
cd "$BACKEND_DIR"
exec "$NODE_BIN" --env-file="$ENV_FILE" dist/scripts/process-billing.js "$1"
```

Define those three values inside the wrapper using the verified private paths, or export them from its trusted launch environment. Use absolute paths and a private log directory. Replace `/PRIVATE/STAGING` in these hPanel UTC entries with the verified short path and confirm the resulting line fits the account's command field.

| Job | UTC schedule | hPanel command | Runs |
| --- | --- | --- | --- |
| General | `*/5 * * * *` | `/bin/sh /PRIVATE/STAGING/jobs.sh --queue=general >> /PRIVATE/STAGING/general.log 2>&1` | Billing and payment webhooks, tracking webhooks, courier operations and reconciliation, imports, labels, expiry and dead-job maintenance. |
| Tracking | `30 3,12 * * *` | `/bin/sh /PRIVATE/STAGING/jobs.sh --queue=tracking >> /PRIVATE/STAGING/tracking.log 2>&1` | 09:00 and 18:00 IST. Discovers due tracking work and claims only `TRACKING_POLL` jobs. Deferred poll retries are eligible at a later tracking run. |

The processor dispatches up to 20 jobs within a 45-second dispatch window and exits within a 75-second watchdog budget. Claims use atomically fenced tokens and a 60-second lease. Expired leases can be reclaimed and a stale claim cannot finish a job for a newer worker. Attempts are bounded, with backoff, durable idempotency references and dead-letter state. Ambiguous courier mutations use reconciliation where a verified adapter supports it. Worker termination stops new claims. Derived tracking and label actions retain their existing per-operation guards.

Check the log exit and counts and each independent worker health route after a scheduled run. Alert on a nonzero exit, missed heartbeats, any growing backlog or unexpected dead jobs. Keep stdout/stderr private and rotate those files. For manual recovery, confirm cron is stopped or a one-off overlap is acceptable under the same lease, resolve DB/provider availability, and run the matching wrapper once. Use platform monitoring and supported reconciliation for ambiguous jobs. Avoid resetting claims, replaying external writes or marking uncertain operations complete. Actual hPanel cron is `NOT VERIFIED`. Local concurrent processor and scoped-heartbeat tests passed. The tracking schedule by itself completes at most 40 jobs per day and can complete fewer under slow responses, so measure sustainable shipment volume and review the capacity before enabling partner tracking.

## 10. DNS, HTTPS, CORS and cookies

1. Confirm the authorized nonproduction frontend and API names in hPanel and their ownership. From the relevant site's instructions, obtain the exact A, AAAA or CNAME values. Record existing zone values, TTLs and ownership. Configure only separately approved staging records, then compare authoritative and recursive answers. Both proposed production hostnames currently returned NXDOMAIN. Production DNS was untouched.
2. Verify staging certificate chains and SANs for both names, and a redirect from HTTP to HTTPS. Hosted Express sends HSTS. Verify its delivered policy, frontend HSTS and whether ingress overrides headers. Parent-domain inclusion and preload require separate ownership and migration review.
3. Configure the exact frontend HTTPS origin in `ALLOWED_ORIGINS` and `AUTH_FRONTEND_ORIGIN`, and the exact API HTTPS origin in the frontend build. Use paired same-site subdomains. The API uses host-only, Secure, HttpOnly, SameSite=Lax session cookies on hosted HTTPS, with no parent-domain cookie override. Check credentialed requests, issuance, tenant changes, logout, disallowed origins and CSRF in a real staged browser. Confirm hPanel proxy addresses and the forwarded chain before setting `AUTH_TRUSTED_PROXIES`.
4. For Google, authorize the exact API callback `https://<staging-api-host>/api/v1/auth/google/callback` for the independent staging client. Add only the origins needed by the selected OAuth client. Verify callback state, the allowlisted browser return path, request-log redaction and logout. Set Resend SPF/DKIM as prescribed for an approved staging sender, confirm the sending identity and restrict recipients to approved test addresses. DNS/TLS, callbacks and sender verification remain `NOT VERIFIED`. [Google server-side OAuth](https://developers.google.com/identity/protocols/oauth2/web-server) · [Resend domain verification](https://resend.com/docs/dashboard/domains/introduction)

## 11. External service readiness

Local provider fixtures exercised application behavior. Authorized provider credentials, approved account contracts, and authenticated sandbox results were unavailable. No provider writes, external notifications, real bookings, payments or refunds were performed. [Phase 8 courier capabilities](phase-8.md) · [Phase 9 tracking contracts](phase-9.md) · [Phase 10 label contracts](phase-10.md)

| External service | Status | Documented capabilities and outstanding evidence |
| --- | --- | --- |
| Razorpay | PARTIALLY VERIFIED | Locked Test/Live configuration, explicit production enablement, signed raw-body webhook at `/api/v1/webhooks/razorpay`, duplicate event handling, server-side payment state checks and local Checkout fixtures. Staging account, callback delivery, capture settings, currency and amount verification are pending. Keep checkout unavailable until approved plan pricing and credentials are supplied. [Standard Checkout](https://razorpay.com/docs/payments/payment-gateway/web-integration/standard/integration-steps) · [Webhook validation](https://razorpay.com/docs/webhooks/validate-test) |
| Resend | PARTIALLY VERIFIED | Send adapter and local email flows are tested. Need independent test API key, verified sender and DNS, delivery/error evidence and authorized recipients. [Resend domains](https://resend.com/docs/dashboard/domains/introduction) |
| Google OAuth | PARTIALLY VERIFIED | Local fixture covers redirect, signed/one-time state, callback token verification and linking. Need independent OAuth client, registered redirect URI and actual account callback in staging. [Google OAuth](https://developers.google.com/identity/protocols/oauth2/web-server) |
| Delhivery | PARTIALLY VERIFIED | Public documentation covers shipment lifecycle, tracking and labels. Obtain account product contract, test key and documented sandbox host. Staging capability unverified and adapter disabled. [Delhivery developer portal](https://developer.delhivery.com/) |
| DTDC | PARTIALLY VERIFIED | Public enterprise consignment services are described. Obtain serviceability/booking/tracking specification, label contract, test credentials and sandbox entitlement. Adapter disabled. [DTDC enterprise](https://www.dtdc.com/b2b-enterprise/) |
| Shree Maruti | PARTIALLY VERIFIED | InnoFulfill describes merchant fulfilment and custom integrations. Confirm product, endpoints and label/tracking contracts, test credentials and environment. Adapter disabled. [InnoFulfill](https://shreemaruti.com/innofulfill/) |
| Ekart | PARTIALLY VERIFIED | Integration materials refer partners to onboarding. Obtain contract, identify serviceability/booking/pickup/tracking/label operations, and verify test access. Adapter disabled. [Ekart FAQ](https://www.ekartlogistics.in/faq) |
| Shadowfax | PARTIALLY VERIFIED | Forward reference documents shipment lifecycle, tracking, callbacks, labels and staging test data. Need authorized credentials, permitted label host, applicable product and sandbox evidence. Adapter disabled. [Shadowfax developer reference](https://developer.shadowfax.in/docs/api-reference) |
| Blue Dart | PARTIALLY VERIFIED | Product materials describe waybill and tracking. Confirm contracted endpoints, formats, sandbox and any partner label access. Adapter disabled. [Blue Dart integrations](https://api.bluedart.com/business-integrations) |
| India Post | PARTIALLY VERIFIED | Parcel and bulk Speed Post products have contractual terms and tracking. Confirm account-specific technical contract, credentials, labels and test access. Adapter disabled. [India Post business parcel](https://www.indiapost.gov.in/mailproducts/premiumservices/businessparcel) |
| TrackCourier | PARTIALLY VERIFIED | Public contract covers tracking and proof of delivery. Confirm intended vendor, supported carrier coverage, webhook and test entitlement. Booking and labels are `NOT APPLICABLE` under the tracking-only policy. Adapter disabled. [TrackCourier API](https://api.trackcourier.io/docs) |

## 12. Security findings and remediation

| Severity | Finding or control | Evidence and follow-up |
| --- | --- | --- |
| CRITICAL | No confirmed finding in the local review. | Hosted controls remain unverified. |
| HIGH | Accidental disclosure of build-time variables or live payment activation would have high impact. No actual disclosure or activation was found. | Restricted browser build variables to the API origin, require HTTPS for hosted origins and added `RAZORPAY_LIVE_ENABLED` defaulting off. Local staged startup checks and bundle canaries passed. No open high-severity code finding in this review. |
| MEDIUM | Host ingress body, timeout and trusted-proxy behavior are unverified. The IP component of persistent login throttling depends on forwarded address handling. | Confirm the exact proxy chain, untrusted forwarding behavior, upstream time and body limits, and ingress rate limits before public launch. Keep the Express trusted-proxy list narrow. Local cookie, CORS, CSRF and brute-force tests cover application behavior. |
| MEDIUM | Authentication throttle/event retention and immutable audit exports need an operations policy. | Persistent counters and audit tables support detection, but account quotas and retention/archiving are open. Review abandoned counters and historical records before opening registration at scale. Audit writes are tenant/platform scoped and associated with application events. A privileged database operator can alter stored audit history. |
| MEDIUM | Parallel in-memory PDF/ZIP and workbook requests need a quota exercise on the selected plan. | Local application bounds cap single requests. Measure concurrency on staging and set an ingress budget before opening bulk features publicly. |
| LOW | Frontend SPA caching and HSTS depend on the actual frontend ingress. | Added fallback/cache rules and staged indexing controls. Verify frontend CSP and HSTS policy, missing assets and refreshed nested routes after publishing to staging. |
| INFORMATIONAL | Dependency and static bundle checks. | Both npm audits reported zero findings. Production frontend output had no source maps or injected canaries. React Router includes an internal localhost parsing base for relative URLs. The production API origin is supplied explicitly. |

- Session tokens are opaque, kept in hosted HttpOnly cookies and stored as hashes. Auth checks include password hashing, account verification, single-use reset, state-bound OAuth, session replacement/revocation and safe redirect handling. Hosted OAuth and mail verification require real staging evidence.
- Tenant scope derives from authenticated active membership. Routes combine server-side role checks, scoped lookups and tenant-aware foreign keys. Local integration and Chrome coverage exercises unauthorized protected access, object and function-level authorization, label ownership and platform roles.
- Checked bound Prisma queries and tagged raw SQL, render escaping, workbook boundaries and formula handling, label filename allowlists, ZIP entry generation and fixed-origin remote artifacts. The official-label HTTPS fetcher pins approved public IPv4 addresses, verifies TLS, rejects redirects and caps bytes. No external probing was performed.
- Browser mutations require the allowed origin, then session CSRF checks for applicable routes. Webhooks use their own signature and replay protections before processing. Local billing and tracking fixtures exercised invalid signatures, idempotency, state checks and retries. API errors and request logs exclude stack traces, authorization headers, cookies, provider payloads and signed file URLs by design and targeted tests.

## 13. Performance and reliability

Local Windows, Node `24.11.1`, npm `11.6.2`, MariaDB `11.8.9`, compiled application in the staging profile on loopback. The smoke test submitted 30 sequential requests per health endpoint. It did not generate simultaneous business traffic or emulate Hostinger networking.

| Measurement | Result |
| --- | --- |
| Cold launch through first successful probe | 14.803 s, including process startup while other checks were running |
| API liveness | 2.34 ms p50, 3.81 ms p95 |
| API readiness with MariaDB | 3.91 ms p50, 5.89 ms p95 |
| API process working set after probe | 191.5 MiB |
| Production JavaScript, all split chunks | 673,478 bytes raw, 204,894 bytes gzip across the separate chunks |

Core list routes use bounded cursor pagination and scoped indexes. API pool connections default to four per runtime. The adapter uses short connect, acquisition and socket deadlines. Account connection budgeting includes every Express and cron instance and any operator connection. The smoke verified the compiled graceful shutdown handler using an IPC-delivered signal event. Actual managed signals and restarts need staging verification. No recoverable request failure or uncaught rejection appeared in the observed runs.

PDFs are bounded and font-subsetted. Label ZIPs include up to 20 items plus a summary, with at most about 10 MiB of PDF payload before archive overhead. ZIP assembly is in memory, so concurrent downloads can take more process memory than their response sizes. Workbook bytes, decompression and row processing have separate caps. Browser modules load by route and immutable asset caching uses content-based names. Measure worker throughput, request concurrency, PDF/ZIP memory, label disk usage in MariaDB and deployment startup with representative synthetic staging traffic before setting production limits.

## 14. Observability and backup

- Probe `/api/v1/health/live` and `/api/v1/health/ready` independently. For a ready failure, retain its correlation ID and sanitized category. Inspect account/node errors, DB availability, database grants, pool limits and the deployed schema marker. Compare the symptom with `/api/v1/health/worker` for each queue.
- Collect structured API logs, correlation ID, method, status, duration and error category. Keep logs private. Restrict access to sanitized operational data and redact sensitive headers, tokens, customer records, payment fields and signed URLs at any external sink. Use platform billing, courier, tracking and label monitoring views for counts, error codes and dead-letter state. Missing cron run, missed heartbeat, increasing oldest-job age, errors, DB quota or elevated response time require operator triage. Record monitoring/alert owners before public traffic.
- Back up the database and recoverable vault keys via separate restricted stores. Track last successful backup, size change, quota, retention and restoration errors. Confirm that a hosted backup covers the managed DB, includes the required encrypted asset tables and can be exported/restored to another isolated destination. Record backup times and approve acceptable RPO/RTO before release.
- The local restore drill produced a 78,148-byte schema and fixture dump with transaction-consistent settings and no DROP, TRUNCATE or DELETE statements. Restoration targeted a fresh, loopback-only local database. It restored 51 tables, ten applied migrations, ten markers and two heartbeat rows. The same readiness probe reported missing schema before restoration and ready afterward. The dump contained zero label assets. Actual Hostinger backup, key recovery, labels and restore are `NOT VERIFIED`.

## 15. Staging deployment evidence

**STAGING NOT VERIFIED.** No authorized hPanel account session, approved staging hosts, accepted staging DB target, or provider test access could be established. No hosted deployment, cron, DNS change, database connection or migration was attempted. Positive evidence is limited to public Hostinger documentation and this workspace's isolated checks.

The staged evidence packet should contain selected account capabilities, authorized staging frontend and API URLs, private database identity/grants/TLS confirmation, release hash, migration and status outputs, HTTPS and host-only cookie checks, restart and encrypted-label restore evidence, UTC cron run timestamps, per-queue count and heartbeat results, and an authenticated Chrome run against the staged pair. Include login, logout, tenant switching, order creation and Excel imports, shipment history, tracking unavailable states, label print/download, cross-tenant denial and platform roles. Keep production data and live provider access out of staging.

## 16. Reproducible local checks

Run commands from the stated application directory. `npm.cmd` is the Windows form. Fixture URLs were supplied privately after checking the exact host `127.0.0.1`, port `43306` and target name. The compiler and browser runners use the local dependencies. All counts below are executed results with zero failures and zero skips for the listed regression tests.

| Directory and command | Result |
| --- | --- |
| `frontend`: `npm.cmd run build` with the approved production API origin supplied at build time | Passed. Output `dist`. Rollup emitted two dependency comment-position warnings from Zod. |
| `frontend`: `npm.cmd run build:staging` with a synthetic HTTPS staging API origin | Passed. Output `dist-staging`. Both artifacts contained `.htaccess`, root and About HTML, and the expected robots/sitemap policy and no source maps. |
| `frontend`: `npm.cmd run typecheck`, `npm.cmd run lint`, `npm.cmd test` | TypeScript and lint passed. Five tests passed. |
| `backend`: `npm.cmd run build`, `& .\node_modules\.bin\tsc.cmd --noEmit`, `npm.cmd run lint` | All passed. |
| `backend`: `npm.cmd run db:validate`, `npm.cmd run db:generate` | Valid schema and Prisma Client `7.10.1` generated. |
| `backend`: `npm.cmd run db:migrate:deploy`, `npm.cmd run db:migrate:status`, `& .\node_modules\.bin\prisma.cmd migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code` | Ten migrations applied to each new local test schema. Migration status current and no schema drift detected. |
| `backend`: `npm.cmd test` | 16 tests including liveness, readiness, error handling, CORS, hosted environment and payment gating. |
| `backend`: `npm.cmd run test:db` | 1. Actual transaction rollback and MariaDB foreign-key enforcement. |
| `backend`: `npm.cmd run test:auth`, `npm.cmd run test:tenancy`, `npm.cmd run test:onboarding` | 11, 8 and 6. Session, OAuth, throttles, RBAC, cross-tenant object safety and business approval. |
| `backend`: `npm.cmd run test:billing`, `npm.cmd run test:orders`, `npm.cmd run test:shipments` | 12, 8 and 8. Razorpay fixtures, webhook authentication, idempotency, imports and booking/reconciliation. |
| `backend`: `npm.cmd run test:tracking`, `npm.cmd run test:labels`, `npm.cmd run test:readiness` | 7, 6 and 2. Tracking replay, private PDFs/ZIP, hosted startup rejection, concurrent workers, stale and queue-specific heartbeat behavior. |
| `frontend`: `npm.cmd run test:browser -- --workers=1 --timeout=90000 --trace=retain-on-failure` | 19 Chrome tests passed in 11.1 minutes via the actual frontend client and Express backend. `PLAYWRIGHT_CHANNEL=chrome`, `BILLING_BROWSER_FIXTURE=1`, `COURIER_BROWSER_FIXTURE=1`, `TRACKING_BROWSER_FIXTURE=1` and `LABEL_BROWSER_FIXTURE=1` enabled synthetic local integrations. |
| Both directories: `npm.cmd audit --json --fetch-retries=0 --fetch-timeout=12000` | Succeeded with zero reported vulnerabilities in either dependency tree. |
| Repository root: `node .local/phase11-runtime.mjs` and `node .local/phase11-restore.mjs` | Private temporary verification helpers. Compiled staged-mode smoke and isolated DB restore passed as described above. |
| Repository root: `git -c 'safe.directory=F:/Shipping Saas' diff --check` | Passed. Git reported Windows line-ending normalization notices. |

The backend total is 85 and the frontend total is 24, including Chrome. Auth fixtures capture email locally. Payment, tracking and courier fixtures simulate provider contracts. Hostinger tests and real provider tests remain unexecuted because the verified account, isolated infrastructure and test credentials were unavailable.

## 17. Outstanding release blockers

| Blocker | Status | Evidence required from staging or the release owner |
| --- | --- | --- |
| hPanel, environments and public routing | BLOCKED | Authorized staging account access, two approved staging names/site slots, Node 24 and native build verification, routing, proxy allowlist, HTTPS and account body/timeout limits. The proposed production names were NXDOMAIN. |
| Managed MariaDB | BLOCKED | Dedicated staging database identity, disposable contents, actual version, grant/TLS evidence, documented packet and DB quotas, migration/drift passed and a hosted restore target. |
| Scheduler and persistence | BLOCKED | Actual UTC general and tracking runs, miss/retry monitoring and private log access. Reboot/redeploy and restore with an encrypted label and its test key. |
| Security and operations | NOT VERIFIED | Managed ingress and cookie evidence, bulk-request pressure and tracking capacity exercise, operational alerts, agreed retention, protected backup/export, recovery objectives and named owners. |
| External checkout, notifications, OAuth and couriers | BLOCKED for enablement | Approved pricing, test credentials, signed callback evidence, sender approval, provider-specific contracts, authorized test results and independent live-service approvals. Keep unverified integrations disabled. |
| Production release | BLOCKED | Staging evidence, resolved launch blockers and separate authorization. |

## 18. Deployment sequence for a separate approved staging execution

1. Verify account capabilities from §4, then allocate staging sites, DNS/TLS, runtime and migration DB identities, secret stores and restricted operator access. Confirm the DB gate in §7 and test restoration using only approved synthetic staging data. Capture a private configuration checklist and record the reviewed release hash.
2. Build both application roots with locked dependencies and the correct profile. Record the target names and artifact hashes. Apply reviewed migrations with the scoped staging identity, check status and drift, and verify readiness SQL. Switch to the lower-privilege API and cron users for runtime.
3. Publish the compiled staging API. Confirm its port, liveness, readiness, HSTS, errors, exact CORS and outbound controls. Publish the staging frontend and check asset headers, nested-route refresh and credentialed browser flows. Run the staged Chrome and security workflows in §15.
4. Set up the two finite staging cron entries after a controlled manual run. Capture actual timestamps, heartbeat responses, lease behavior and sanitized logs, then test restart/redeploy. Run the encrypted PDF restore drill. Verify monitoring and review quotas with bounded synthetic workloads. Enable only separately approved test integrations.
5. Review the evidence packet, all blockers and rollback exercise before requesting a new production decision. Keep this report with the selected release artifact.

## 19. Rollback, incident response and secret rotation

1. On failed readiness, unexpected migration, loss of label access, persistent job errors or data inconsistency, stop promotion. Capture UTC times, release hash, affected environments, correlation IDs and sanitized error categories. Pause staging cron and disable affected writes or optional provider ingress where applicable. Protect the existing DB, logs and key material.
2. For an application regression, republish the previous compatible API and frontend artifacts and invalidate cached HTML. Verify that the installed schema and any new data are compatible before permitting writes. Phase 11 adds the heartbeat table and schema marker. Keep additive DDL in place when it is compatible. Confirm liveness, readiness, cookie behavior and each relevant cron check on recovery.
3. For migration or corruption failures, preserve a fresh snapshot and investigate the applied migration state. Restore an approved encrypted backup into a new isolated schema using its matching keys. Verify migration history, counts, references, tenant authorization, sample assets and queued operations before any cutover. Externally visible operations need authoritative reconciliation before retrying. Cutover and DDL repair require explicit operator authorization and recovery point review.
4. On suspected credential exposure, replace runtime and CI/hPanel credentials through private stores, update all API and cron consumers, and revoke obsolete credentials after verification. Rotate auth signing material with planned session invalidation where needed. For label and courier vaults, provision a new current version with the old key as previous. Test old and new data, retain controlled backup keys through the retention window, and plan re-encryption before retiring the old key. For signed webhooks, coordinate the documented dual-secret retry window, check events in Test Mode, then revoke the prior secret. Keep a private audit trail of rotation and the post-change smoke results.

Hosted rollback, alerts and secret rotation remain `NOT VERIFIED` pending the staging exercise.
