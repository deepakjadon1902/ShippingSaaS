# Hostinger compatibility matrix

Status date: 2026-12-07. The intended account is Hostinger Business Web Hosting. No authenticated hPanel session, staging domain, TLS certificate, hosted database, or deployment was available in Phase 24. Rows below distinguish local evidence from account verification and do not invent Hostinger limits.

| Requirement | Application requirement | Hostinger capability/evidence | Status | Recommended resolution |
| --- | --- | --- | --- | --- |
| Node version | Node 24.x for API, Vite build and worker | Local runtime is Node 24.11.1; account runtime/patch not inspected | unverified | Record hPanel runtime and select a supported security-patched Node 24 build |
| API process model | Long-running compiled `backend/dist/server.js`, graceful SIGTERM | Account process model/restart policy unavailable | unverified | Deploy a disposable staging app and verify start, restart and SIGTERM behavior |
| Port/reverse proxy | Listen on assigned `PORT`, trusted proxy only when verified | Assigned port and proxy headers unavailable | unverified | Capture assigned port and proxy IP/routing in staging |
| Build/start commands | Backend `npm run build`, `node dist/server.js`; frontend `npm run build`, serve `dist` | hPanel command/root configuration unavailable | unverified | Confirm application roots and commands with a staging deployment |
| Environment variables | Private backend/worker values; public frontend API origin | hPanel environment store not accessible | unverified | Enter isolated staging values privately and record names, not values |
| HTTPS/TLS | HTTPS frontend/API, secure cookies, strict hosted origin checks | DNS/TLS state unavailable; proposed names had no DNS answer in local probe | unverified | Create staging hostnames, issue TLS, verify redirects/certificate/proxy headers |
| SPA fallback | Serve static files and rewrite protected routes to `spa.html` | Host-specific rewrite behavior unavailable | unverified | Verify direct `/app`, `/admin`, `/status` navigation on staging |
| Request limits | API 64 KiB JSON, 30 s request/35 s socket timeouts; bounded XLSX/PDF | Host ingress timeout/upload limit unavailable | unverified | Measure account limits and set lower application limits where needed |
| MariaDB version | MariaDB/MySQL connector, Prisma 7.10.1, transactions/FKs | Account version, host, grants and quota unavailable | unverified | Run authenticated staging `SELECT VERSION()` and grant/TLS probes |
| Database TLS certificate | Strict TLS with hostname verification for the Hostinger database hostname | Credential-free Node.js MySQL STARTTLS inspection on 2026-12-07: TLS 1.3, Let's Encrypt `YE1`, SAN `*.hstgr.io`/`hstgr.io`, Node authorization successful with the default CA store | certificate verified; database access unverified | Keep `sslaccept=strict`; use no `sslcert` for the publicly trusted chain unless an independently verified CA bundle is required |
| Prisma migrations | `prisma migrate deploy` with reviewed migration identity | Hosted migration permission unavailable | unverified | Apply to isolated staging only; record status and schema diff |
| Persistent label storage | Encrypted ciphertext currently stored in `shipping_label_assets` MariaDB `MEDIUMBLOB`; keys outside DB | Database backup and key-retention capability unavailable | unverified | Verify DB backup includes blobs and rehearse key-assisted restore |
| Worker process | Finite Node worker, separate queues, MariaDB leases/heartbeats | Long-running worker entitlement unavailable | unverified | Verify independent worker or use documented finite cron invocations |
| Cron jobs | Tracking at 03:30/12:30 UTC; general/communications cadence after quota check | Cron availability, frequency and execution limit unavailable | unverified | Confirm hPanel cron capability and capture one real staging run |
| Filesystem | No required application label filesystem; private temp/output must not be assumed persistent | Persistent path policy unavailable | unverified | Keep durable assets in DB/object storage; verify any temp/output path |
| Backup/restore | MariaDB logical backup plus encryption-key recovery | Host backup export/restore access unavailable | unverified | Obtain isolated restore destination and evidence of counts, FKs and label decrypt |
| Subdomains | Separate frontend and API origins | DNS/account ownership unavailable | requires user action | Confirm domain ownership, DNS records and certificate plan |

## Operator evidence commands

Run only with an approved staging account and synthetic data. Never paste credentials or raw dumps into chat.

```text
node --version
SELECT VERSION(), @@character_set_server, @@collation_server, @@foreign_key_checks;
npm run db:migrate:status
npm run db:migrate:deploy
curl -I https://<staging-frontend>/
curl -i https://<staging-api>/api/v1/health/live
curl -i https://<staging-api>/api/v1/health/ready
```

Until these account-level checks are captured, Hostinger compatibility and staging deployment remain unverified.
