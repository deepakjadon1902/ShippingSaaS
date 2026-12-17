# Phase 16 — Financial Operations, COD Settlement and Reconciliation

Status: complete for local development only. No Hostinger connection, production database, real payment, real courier payout or external settlement confirmation was used.

## Initial gap analysis

Phase 6 already owns subscription billing. Its Razorpay checkout, captured-payment requirement, signature and webhook verification, idempotency, invoices, refunds, lifecycle jobs and billing audit records were preserved. Phase 16 does not recreate subscription billing.

The genuine gap was shipment finance. Orders already carried COD/prepaid values and shipments already carried provider, AWB, currency and tracking state, but there was no persisted COD settlement, courier remittance evidence, verified-receipt distinction, immutable financial posting, discrepancy workflow, settlement import history, financial statement, or platform financial oversight. Delivery and tracking state therefore had no safe financial equivalent, which is intentional: delivery is not proof of remittance.

## Financial data model

The additive MariaDB/Prisma migration `20261125120000_financial_operations` adds:

- `CodSettlement`: one tenant/provider/shipment settlement with the expected COD snapshot, reported, verified received, deductions, discrepancy, currency, lifecycle status and reconciliation timestamps.
- `CourierRemittance`: immutable source evidence from a provider API/webhook, statement upload or controlled manual entry. It stores AWB, external reference, idempotency key, gross and deduction amounts, currency, evidence reference, verification state and actor.
- `SettlementImport` and `SettlementImportRow`: bounded CSV/XLSX preview, row errors, duplicate detection, import digest, confirmation, expiry and history.
- `FinancialLedgerEntry`: append-only `COD_EXPECTED`, `COD_RECEIVED`, `COURIER_DEDUCTION`, `ADJUSTMENT` and `REVERSAL` postings with direction, currency, idempotency key, actor, reason and reversal linkage.
- `FinancialException`: open/resolved/rejected unknown-AWB, amount, duplicate, missing-shipment, invalid-reference and disputed-amount records.

Subscription invoices/payments remain the Phase 6 source of truth for subscription entitlement. The COD ledger is a separate source of truth for shipment settlement. All amounts use MariaDB decimal columns and server-side minor-unit `BigInt` arithmetic. No floating-point financial calculation is used.

## COD lifecycle and formulas

1. A confirmed COD booking snapshots a positive order `codAmount` into `CodSettlement` and posts one idempotent `COD_EXPECTED` debit. Prepaid and zero-COD shipments have no COD settlement.
2. A delivery/tracking event changes operational state only. It never creates `COD_RECEIVED` and never marks a settlement settled.
3. A remittance is recorded as evidence first. It must match the tenant, assigned provider, AWB and currency. Unknown AWBs, non-COD shipments, currency mismatches and duplicate provider references remain visible as exceptions.
4. `reported = Σ grossAmount` for active matched remittances. `deductions = Σ deductionAmount`. `verifiedReceived = Σ (grossAmount − deductionAmount)` only for remittances explicitly verified by an authorized actor.
5. `discrepancy = expected − verifiedReceived`. A positive value is outstanding. Cumulative reported amounts above expected create an open amount-mismatch exception and the settlement remains disputed.
6. A settlement is `PENDING` until verified receipt exists, `PARTIAL` when verified receipt is positive but below expected, `SETTLED` when verified receipt equals expected with no open mismatch, `DISPUTED` when an open exception applies, and `REVERSED` only through a traceable correction. A cancelled COD shipment with no remittance becomes `NOT_APPLICABLE` through a compensating reversal of the expected posting.

Historical postings are never edited. Corrections use a reversal or a new auditable adjustment. Reversal and adjustment idempotency keys prevent duplicate ledger entries.

## Imports, exceptions and background jobs

CSV/XLSX statements are limited to 10 MB and 5,000 rows. Header mapping validates AWB, amount, deduction, reference, currency, date and evidence columns. Preview rows retain the original payload and row-level errors. Duplicate references and idempotency keys are reported rather than discarded. Confirmation imports only valid rows and can be replayed safely.

The existing finite MariaDB worker handles `FINANCIAL_RECONCILIATION`, `FINANCIAL_IMPORT` and `FINANCIAL_STALE` jobs with the existing atomic lease, retry, dedupe and dead-letter behavior. Reconciliation and stale-preview work is bounded. Unverified evidence never posts a received amount, and no automatic unverified adjustment is created.

## Merchant and platform workspaces

`/app/financial` provides database-backed COD expected, courier-reported, verified-received, outstanding, deduction, open-exception and unmatched-remittance metrics, settlement history, exception history and a bounded CSV statement link. It explicitly explains that delivery status alone does not mark COD received and has loading, empty, error and permission states.

`/admin/financial` provides platform-wide expected/reported/received/discrepancy totals, courier remittances, open exceptions and import history. Tenant financial reads use the active tenant and `financial.read`. Imports and adjustments require management permissions. Platform reads use `platform.financial.read`; mutations require `platform.financial.manage`. Support administrators can read but cannot post adjustments. Every verification, rejection, reversal, adjustment, import and exception decision records actor, timestamp, reason and references. Decrypted courier credentials are never returned.

## Security and integrity

- React never connects to MariaDB and no database credential is exposed to the frontend.
- Tenant routes use server-side active-tenant scope and return not-found for cross-tenant references.
- Platform routes are separate from tenant routes and have independent read/write permissions.
- Session cookies, CSRF checks, strict CORS, input validation, upload limits and bounded exports remain enforced by the existing foundation.
- Unique tenant/provider/idempotency constraints, immutable ledger rows, compensating reversals, transaction rollback and foreign keys are exercised against MariaDB.
- The Phase 6 Razorpay system remains authoritative for subscription activation. Frontend success or an unverified callback cannot activate a subscription.

## Files and migration

New backend financial module files:

- `backend/src/modules/financial/amounts.ts`
- `backend/src/modules/financial/reconciliation.ts`
- `backend/src/modules/financial/imports.ts`
- `backend/src/modules/financial/queries.ts`
- `backend/src/modules/financial/router.ts`
- `backend/prisma/migrations/20261125120000_financial_operations/migration.sql`
- `backend/tests/financial.test.ts`

Frontend financial files:

- `frontend/src/services/financial-api.ts`
- `frontend/src/pages/financial/FinancialWorkspace.tsx`
- `frontend/src/pages/financial/AdminFinancial.tsx`
- `frontend/tests/financial.spec.ts`

Existing integration points were extended in the Prisma schema, tenant/platform permissions and routers, shipment booking/cancellation, the finite billing worker, portal navigation, and courier test cleanup. The migration is additive and was applied to both isolated local databases.

## Verification evidence

- Local database: MariaDB `11.8.9-MariaDB` on loopback only.
- Prisma Client generation: passed with Prisma `7.10.1` and `@prisma/adapter-mariadb`.
- Prisma validation: passed.
- `prisma migrate status`: all 12 migrations up to date on both `shipping_phase15_test` and `shipping_phase16_full_test`.
- `prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code`: “No difference detected” on both isolated databases.
- Backend typecheck, lint and production build: passed.
- Frontend typecheck, lint and production build: passed. The build used a temporary HTTPS placeholder for `VITE_API_BASE_URL`; no environment file was changed. The only output was two existing Zod Rollup annotation warnings.
- Backend dependency audit: 0 vulnerabilities. Frontend dependency audit: 0 vulnerabilities.
- Frontend unit/component tests: 8 passed.
- Focused financial integration: 16 passed, including expected COD, partial and multiple remittances, deductions, unknown AWBs, duplicate rows, rollback, concurrent idempotency, reversals, cancellation, tenant isolation, platform permissions and statement export.
- Final backend unit/contract suite: 50 passed. It includes the 16 financial tests.
- Phase 1–15 integration regression outside the duplicated financial command: 80 passed — database 1, auth 11, tenancy 8, onboarding 6, billing 12, orders 8, shipments 12, tracking 7, labels 6, dashboard 7 and readiness 2.
- Distinct backend checks represented by the final run: 130 (`npm test` 50 plus the 80 non-duplicated integration checks). The separate `test:financial` command also passed all 16 and is included in the 50 count.
- Focused Chrome workflow: 1 passed. It starts the local frontend and Express servers, creates an isolated merchant fixture, opens `/app/financial`, verifies the evidence warning, metrics, empty states, statement link and mobile width, then cleans up.

## Remaining limitations

- No Hostinger credentials or production access were used, so production connectivity is intentionally unverified.
- Courier settlement API/webhook availability is not claimed for any provider. Local statement/manual evidence is labeled unverified until an authorized provider contract and account are supplied.
- No real merchant data, live Razorpay transaction, courier payout or production deployment was used.
- Platform overview/job-operations expansion, notifications, support, broader reporting and Phase 17 remain outside this phase.
- RTO financial policy beyond the persisted shipment/order evidence requires an approved accounting decision. The current engine does not invent a courier collection or payout for an RTO.
