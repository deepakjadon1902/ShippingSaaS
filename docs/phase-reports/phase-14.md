# Phase 14 — Order-to-delivery workflows

## Initial gap analysis

Reviewed the roadmap, Phases 7–10 and 12–13, the eleven migrations, and the existing order, shipment, tracking, label, job, audit, permissions and dashboard code and tests. The accepted Phase 14 brief prioritizes the merchant order-to-delivery flow. Reporting and export expansion from the earlier roadmap remains deferred.

| Area | Existing behavior to preserve | Verified gap and scope |
| --- | --- | --- |
| Order intake and preparation | Validated manual/XLSX intake, draft revisions, audit history, line totals, COD rules and package checks. | Confirmed/ready orders missing shipping data cannot return to editing. Order detail does not show a linked booking attempt or shipment. |
| Booking | Scoped quote checks, durable attempts, one active order slot, idempotency, transactional confirmed AWB and unique provider/environment AWB. Worker lookup after an uncertain dispatch already exists. | The normalized provider result accepts terminal `FAILED` with ambiguous reason codes. That can release the order slot even when the provider did not confirm rejection. Merchant needs explicit recovery guidance and an order-level link to the attempt. |
| Shipment and tracking | Confirmed booking root, persisted normalized tracking, replay deduplication, monotone milestones and terminal conflict reconciliation. | Merchant shipment views mainly present booking state. Pickup and cancellation do not consult current tracking before dispatch. A cancellation confirmation can conflict with terminal tracking. Future-dated events can enter the current projection. |
| Courier capabilities and labels | Verified environment-specific registry and capability gates, encrypted credentials and labels, batch outcomes and safe retries. | Offer rows do not explain common unavailable reasons. Existing label workspace needs a clear link from confirmed booking and shipment views. |
| Dashboard and operations | Phase 13 status aggregation and bounded operational feeds. Platform operation, tracking and label monitors and audited reconciliation. | An active booking still counts under orders awaiting a shipment. Shipment status metrics lack consistent merchant status drill-down. Admin has no bounded list of current delivery exceptions and returns. |

## Workflow and state rules

1. Merchants use the existing manual or Excel intake. An authorized user can reopen a confirmed or ready order for corrections if it has no shipment history and no active booking. The server checks the revision under a tenant lock, then records the command and audit history. Before booking, it validates recipient and address data, order lines, package dimensions and weight, and prepaid or COD terms.
2. An eligible order can use an assigned courier with verified capabilities for the active environment. Rates, when available, bind to the order revision, service, courier account and expiry. The UI explains why unavailable capabilities cannot be used. All eight real integrations retain their unverified status and disabled operations.
3. Booking writes a durable, idempotent attempt before dispatch. Only authoritative confirmation creates the shipment, AWB and item snapshot in one transaction. Explicit rejection closes the attempt. A pending response, timeout, malformed result, ambiguous `FAILED` or duplicate AWB keeps the booking slot reserved. A duplicate AWB rolls back shipment creation and records the unresolved attempt separately.
4. Once a request may have reached the courier, the worker uses lookup only. Authorized platform staff can queue a lookup when the original credential, adapter version and verified capability still match. The request is tenant-locked and audited. The merchant page shows when to monitor the attempt, contact an administrator, or start a new booking after rejection.
5. Confirmed shipments link to the existing label and tracking workspaces. Merchant PDFs and official courier PDFs retain distinct presentation, and official labels require verified capability and valid provider content. Existing encrypted storage, authorization, per-shipment batch results and safe retry apply.
6. A booked shipment can request verified pickup or cancellation before physical movement. Confirmed pickup scheduling can display **Pickup scheduled**. Only tracking establishes physical collection. The worker checks eligibility again before its first send and closes a queued action if shipment tracking has advanced. Authoritative cancellation clears the active shipment slot and retains history. If cancellation confirmation conflicts with delivered or completed return tracking, the operation stays uncertain for platform review and the shipment stays terminal.
7. Normalized tracking drives collection, transit, delivery attempts, delivery, returns and exceptions. Webhook replay is deduplicated, delayed events follow the milestone and terminal rules, and future-dated events stay in the timeline until eligible for reconciliation. Order detail shows fulfillment separately from its commercial state. Shipment, tracking and dashboard views share lifecycle semantics. Orders awaiting shipment exclude an active booking or shipment.

The model supports one active shipment per order. A confirmed cancellation allows a new booking using the stored order. Split shipments, COD settlement and actual carrier cost accounting remain outside Phase 14.

## API and interface changes

| Surface | Change |
| --- | --- |
| Tenant orders | `GET /api/v1/tenants/:tenantId/orders/:orderId` adds `fulfillment` with up to five recent shipments, the active or latest booking, and reopen eligibility. `POST …/orders/:orderId/reopen` takes a revision and an idempotency key. The order list accepts `awaitingShipment=true`. |
| Tenant shipping | `GET …/shipping/providers` explains unavailable capabilities, `GET …/shipping/operations` accepts `orderId` and `state`, and `GET …/shipments` accepts `status`. Shipment detail includes the current stage, pickup confirmation, pre-pickup eligibility and any active operation. |
| Tenant tracking | List and detail show the current stage. Timeline entries add `futureDated`. Cancelled shipments retain history and stop accepting tracking refresh. |
| Platform courier operations | `GET /api/v1/platform/courier-exceptions` lists current delivery attempts, exceptions and active returns with bounded status filtering. The operation monitor shows worker state and audit-controlled lookup through the existing reconcile endpoint. These operations require `platform.couriers.manage`. |
| Merchant portal | Order detail links to booking and shipments. Booking links to the confirmed shipment, labels and recovery guidance. Shipment detail links to tracking and labels and shows only eligible actions. Dashboard links open filtered shipment records. |
| Admin portal | Courier operations show delivery attempts and returns alongside booking, pickup, cancellation and worker errors. Existing links open tracking and label monitoring. The exception list returns carrier, business, AWB and coarse operational status. |

## Files changed in Phase 14

- Backend order, shipment, tracking and dashboard modules in `backend/src/modules/orders/{orders,router}.ts`, `backend/src/modules/shipments/{admin,lifecycle,operations,router}.ts`, `backend/src/modules/tracking/{events,router,sync}.ts`, and `backend/src/modules/dashboard/{queries,workspace}.ts`. `lifecycle.ts` is new.
- Frontend status and API services in `frontend/src/domain/shipment-status.ts` and `frontend/src/services/{dashboard,orders,shipments,tracking}-api.ts`. The domain status file is new.
- Frontend workspaces in `frontend/src/pages/orders/Orders.tsx`, `frontend/src/pages/portal/ClientPortal.tsx`, `frontend/src/pages/dashboard/metrics.tsx`, and `frontend/src/pages/shipments/{AdminShipments,ShipmentBooking,Shipments,Tracking}.tsx`.
- Tests in `backend/tests/{courier-fixture,dashboard-fixture,dashboard.integration,shipment-lifecycle.test,shipments.integration}.ts` and `frontend/tests/{orders,shipments}.spec.ts`. `shipment-lifecycle.test.ts` is new. The existing order browser setup waits for the created business to appear before navigating so the browser cannot interrupt the pending creation request.
- This report and the [master development roadmap](../MASTER-DEVELOPMENT-ROADMAP.md).
- The existing MariaDB tables, indexes and constraints support the workflow. Phase 14 adds no migrations or dependencies.

## Verification

The isolated Chrome and backend regression schemas ran on loopback MariaDB 11.8.9. All 11 existing migrations applied to each schema. Prisma Client 7.10.1 generated successfully, `prisma validate` passed, and `prisma migrate status` reported both schemas current. A live-schema-to-Prisma-schema diff returned zero drift on each database.

| Backend command | Passed |
| --- | ---: |
| `npm run test` | 21 |
| `npm run test:db` | 1 |
| `npm run test:auth` | 11 |
| `npm run test:tenancy` | 8 |
| `npm run test:onboarding` | 6 |
| `npm run test:billing` | 12 |
| `npm run test:orders` | 8 |
| `npm run test:shipments` | 11 |
| `npm run test:tracking` | 7 |
| `npm run test:labels` | 6 |
| `npm run test:readiness` | 2 |
| `npm run test:dashboard` | 7 |
| **Backend total** | **100** |

The database-backed regression covers invalid order and package data, tenant and role denial, concurrent and idempotent submission, explicit rejection, uncertain lookup, AWB uniqueness and rollback, unsupported capabilities, tracking event deduplication and ordering, delivery and RTO, cancellation and pickup rules, label failure recovery, and database-backed dashboard consistency. Security tests include session, CSRF, CORS, signed webhook, cross-tenant file access and credential redaction checks.

Backend and frontend production builds, explicit TypeScript checks and ESLint passed. The frontend unit suite passed 8 of 8. Each dependency audit reported zero vulnerabilities. The frontend build emitted two Rollup annotation warnings from Zod. A scan of application build output found no courier fixture markers.

The full Google Chrome run exercised 21 workflows with one worker and the local billing, courier, tracking and label fixtures enabled. It passed 19 on the first run. A Vite readiness request received a transient MariaDB 503, and the Excel test navigated before its fixture business finished creating. The targeted rerun passed all three selected cases. It verified Vite readiness, the corrected Excel setup and import, and the updated order-to-shipment workflow. All **21 distinct Chrome workflows** passed across both runs, bringing the distinct total to **129 passed** across backend, frontend and browser suites.

## External verification and remaining scope

Courier serviceability, rates, booking, pickup, cancellation, official labels and tracking were exercised by local test fixtures through the application adapter and capability checks. Real accounts, courier sandbox and live contracts, physical printers, real customer shipments, and real payments remain unverified. Hosting, deployments, production databases, DNS and production configuration were outside this local phase. Phase 15 requires separate approval.
