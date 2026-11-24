# Phase 0 report · Architecture and planning

18 November 2026 · Ready for approval

## 1. Objective

Confirm the greenfield workspace and establish an implementation design for BrajMart Shipping SaaS. This report is the entry point for Phase 0.

## 2. Features implemented

Planning deliverables are complete. The design covers the two applications, three user experiences, business lifecycles, normalized SQL model, security boundaries, external integrations, reporting, deployment and approval checkpoints for Phases 1–12.

## 3. Files created

| File | Deliverable |
| --- | --- |
| [architecture.md](../architecture.md) | System diagram, functional architecture, shipment and billing flows, analytics definitions and phase gates |
| [database-design.md](../database-design.md) | Logical ERD, tenant-aware relationships, uniqueness, money and time conventions, and retention proposal |
| [api-documentation.md](../api-documentation.md) | REST conventions, frontend transport, error handling, scope, pagination and idempotency |
| [security.md](../security.md) | Session/CSRF/OAuth design, tenant authorization, permission matrix, secrets and audit |
| [deployment.md](../deployment.md) | Hostinger evidence, staging checks, cron, release and recovery |
| [courier-integrations.md](../courier-integrations.md) | Eight provider capability contracts and an onboarding matrix for all eight named providers |
| [testing.md](../testing.md) | Live frontend-to-API acceptance and phase-specific verification |
| This report | Environment evidence, limitations, external dependencies and approval decision |

## 4. Files modified

The workspace started empty. This phase added the files listed above.

## 5. Database changes

The ERD is a design. No database was created or contacted and no migrations were run.

## 6. API endpoints created

The planned Phase 1 endpoints are `GET /api/v1/health/live` and `GET /api/v1/health/ready`. Endpoint implementation starts in Phase 1.

## 7. Frontend functionality created

The three experience layouts and API client are specified. Frontend foundation work starts in Phase 1.

## 8. Security measures implemented

Phase 0 specifies server-resolved tenancy, role and entitlement checks, signed webhook verification, credential encryption, signed-in and anonymous CSRF state, audit policy and cross-tenant verification. Controls will be implemented and exercised in their assigned phases.

## 9. Checks executed

Inspected the current path and initial hidden directory entries. Ran `git status --short`, `node --version`, `npm.cmd --version`, local MySQL command and Windows-service discovery, and a public HTTPS HEAD request to the existing reference. Attempted browser observation through the browser bridge and the Windows app surface. Reviewed official product documentation for hosting, toolchain, payments, identity and courier capabilities. Checked documentation structure, local links, required ERD entities, and the UTC conversion using the Windows time zone for Kolkata.

## 10. Actual results

| Check | Result |
| --- | --- |
| Workspace | Verified `F:\Shipping Saas`. The initial directory listing was empty and Git reported that it was outside a repository. |
| Installed toolchain | Verified Node.js `v24.11.1` and npm `11.6.2`. The local Node patch predates the November Node 24 security release. [Node.js security release](https://nodejs.org/en/blog/vulnerability/november-2026-security-releases/) |
| Development database | No `mysql` or `mysqld` command or named MySQL/MariaDB Windows service was detected. No development connection details were supplied. Live connectivity is unverified. |
| Reference URL | Public HTTPS returned 307, then 200 at the overview route. The browser bridge was unavailable and native app approval timed out. Visual and interactive review remains pending. Use the master brief as the source of the mapped reference workflows. [Reference dashboard](https://labels.brajmart.com/) |
| Hosting | Business plan support, separate app roots and finite cron verified from official guidance. Account-specific installation and database access remain unverified. [Hostinger Node deployment](https://www.hostinger.com/support/how-to-deploy-a-nodejs-website-in-hostinger/) · [Monorepo deployments](https://www.hostinger.com/support/how-to-deploy-monorepos-with-npm-yarn-or-pnpm-on-hostinger/) · [Node cron](https://www.hostinger.com/support/how-to-run-cron-jobs-for-node-js-websites-at-hostinger/) |
| External integrations | Public documentation and onboarding leads researched. Courier, payment, Google OAuth and email connections await their implementation phases and staging access. |
| Documentation | Passed checks for eight Markdown files, 12 relative links, four Mermaid blocks with balanced fences, all 13 roadmap phases, all 16 reporting sections and all 30 required ERD entities. The diagrams were checked structurally. |
| Tracking schedule | Verified 09:00 and 18:00 Asia/Kolkata convert to 03:30 and 12:30 UTC. |

## 11. Build and type-check results

Build, lint, unit, integration, authorization and database tests are not applicable to this documentation-only phase. No build or runtime test result is claimed.

## 12. Known limitations and risks

| Dependency or risk | What is needed |
| --- | --- |
| Database engine requirement | Hostinger calls its managed service MySQL in hPanel and documents its engine as MariaDB. Choosing that service requires explicit acceptance if MySQL means Oracle MySQL for this project. Use the Prisma `mysql` datasource on either approved target. [Hostinger engine documentation](https://www.hostinger.com/support/1583226-which-database-management-system-is-used-at-hostinger/) |
| Hostinger account specifics | Verify service/version, site slots, separate staging credentials, TLS, host/port, build/cron paths and permissions in the actual account. Run a real Node-to-DB staging probe before production. |
| Courier contracts and quotas | Test access, enabling permissions, rate limits, webhook authenticity and duplicate/timeout reconciliation differ by provider. Integrations without verified capability stay disabled. |
| Reference UI | A visual review is useful before the Phase 4 portal layout. Public HTTP reachability does not verify screen content or operations. |
| Business launch policies | Confirm plan versions and limits, trials/grace periods, billing/invoicing rules, SLA commitments, notification sender and retention policy in their respective phases. |

## 13. Credentials and access required by phase

| Phase | External dependency |
| --- | --- |
| 1 | Dedicated development MySQL database and application credentials for a successful readiness query. The API health, proxy and unavailable-DB tests can proceed independently after approval. |
| 2 | Google OAuth client settings and a verified email sender/provider for real login, account email and reset verification. |
| 4 and 12 | Authorized account and domain access for staging/production verification, GitHub deployment, SSL/DNS, backup and cron setup. |
| 6 | Razorpay Test Mode account and keys plus a per-environment webhook secret. Live credentials and enabled products are required at release. |
| 8–9 | Applicable courier staging credentials, service contracts, warehouse IDs and webhook onboarding details. Confirm the intended TrackCourier vendor. |

## 14. Deployment implications

Deploy the two roots to separate HTTPS sites. Use explicit production CORS and independent environment settings. Convert the tracking schedules to 03:30 UTC and 12:30 UTC. Hostinger's finite cron drives the MySQL queue. Have a verified staging migration and restore run before a production release.

## 15. Remaining work

Phase 1 implementation and all subsequent application phases await approval. Account-specific deployment, successful development database readiness, visual reference review and integration acceptance remain open as described above.

## 16. Recommendation and approval

Approve Phase 1 for independent React and Express foundations, Prisma 7, health/readiness, and live browser-to-API verification. Use Node.js 24 LTS with a current security patch and separate app manifests. For the production engine, approve Hostinger's MySQL-compatible MariaDB service if that meets the brief. If Oracle MySQL is mandatory, retain it for development and defer production database selection until a compatible arrangement is approved.
