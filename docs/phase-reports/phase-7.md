# Phase 7 report · Orders and Excel imports

18 November 2026

## Orders

The [additive migration](../../backend/prisma/migrations/20261118200000_orders_and_imports/migration.sql) creates `merchant_orders`, `merchant_order_items`, `merchant_order_events`, `merchant_order_commands`, `order_imports` and `order_import_rows`. It appends the import job kind to the existing MariaDB queue and adds readiness marker 6. Composite tenant/order and tenant/import foreign keys protect associations. Tenant-leading indexes support newest-first listing, status and payment filters, import progress and unique normalized merchant numbers. Restricted deletion preserves orders and imports when a business is archived. Timestamps are stored in UTC.

The Orders workspace handles manual drafts, multiple line items, full customer and recipient details, delivery addresses, INR amounts, optional tax amounts, COD, weight and dimensions. It also provides revision-checked draft edits, order history, a duplicate-draft action, bulk transitions, and server-side search, filtering and pagination. Filtered XLSX export is limited to 500 records per download. A duplicate starts as an independent draft with a fresh merchant number. External and cancellation references are cleared.

| From | Allowed changes |
| --- | --- |
| `DRAFT` | Edit, confirm, or cancel with a reason. |
| `CONFIRMED` | Mark ready when weight and all dimensions are present, or cancel with a reason. |
| `READY_TO_SHIP` | Cancel with a reason. |
| `CANCELLED` | Keep the record and its history. Authorized users can duplicate it as a fresh draft. |

Order and item values use fixed-precision MariaDB decimals. The server uses integer paise arithmetic for item totals, subtotal and total. Shipping and explicit tax increase the total and discounts reduce it. COD must be positive and at most the total. A tax amount may be entered when it applies. Phase 7 sets no tax rates. Per-order revisions protect concurrent edits and transitions. A bulk operation accepts at most 25 orders and rolls back the entire selection if any order fails authorization or validation. No shipment, courier call, label, tracking result or AWB is created by the order workflow.

## Workbook template and preview

| Worksheet | Content |
| --- | --- |
| Orders | One row per merchant order. Includes identification, customer and recipient, address, payment and package fields, and the first item. |
| Additional Items | Optional additional product rows linked to a merchant order number from Orders. The additional sheet uses the provided header names and aliases. |
| Guide | Column usage, units, and preview instructions. |

The selected order worksheet can use a custom name. Labeled columns match case-insensitively after removing punctuation, with supported aliases such as `order number`, `phone` and `PIN`. Merchants can map an alternate primary worksheet column by number. An explicit mapping overrides header detection, and one source column can serve only one field. Ambiguous or missing required mappings produce a readable error. The preview shows row location, merchant number, validity and field errors. It keeps rejected or duplicate rows out of order creation. Failed-row downloads identify original worksheet positions and reasons so the merchant can correct the source file.

The default upload caps are 2 MiB and 250 total data rows across the order and item sheets. Backend-only `ORDER_IMPORT_MAX_BYTES` and `ORDER_IMPORT_MAX_ROWS` can configure them up to 4 MiB and 1,000 rows. The archive expands to at most 12 MiB, with up to 48 ZIP entries, three worksheets and 64 columns per worksheet. Two uploads can parse concurrently per API process. Preflight verifies the ZIP and XML before ExcelJS reads the workbook. It rejects encryption, macros and unsupported archive parts, external relationships, DTDs, and invalid or oversized coordinates. Mapped formula, date and other rich cell types are rejected as row errors. Spreadsheet names and merchandise identifiers remain plain values. Export writes user-supplied strings as native XLSX text cells. [ExcelJS API](https://github.com/exceljs/exceljs) · [yauzl ZIP size validation](https://github.com/thejoshwolfe/yauzl)

## Import processing and retention

Preview uses SHA-256 over file bytes and the column overrides, scoped by tenant. Matching uploads reuse the prior preview or completed result. Expired unconfirmed previews can be recreated. Merchant numbers are trimmed and case-insensitive within one business. All rows sharing a duplicated main-sheet number are marked duplicate. Existing orders are detected at preview, and numbers taken after preview are skipped and recorded during confirmation.

Explicit confirmation freezes the validated row payloads and enqueues durable work. The API processes the first batch of up to 20 orders immediately when it can claim the job. The compiled `jobs:process` entry handles remaining batches, retries, and expiry using the existing Hostinger-compatible database queue. Each batch holds the tenant lock and a checked lease, rechecks the confirming member and business entitlement, then atomically writes orders, order events and row outcomes. Another worker can reclaim an expired lease. Failed claims use the shared backoff and dead-letter rules. Failed import jobs appear under Failed jobs for authorized platform administrators. Per-tenant history shows progress and error counts.

The original workbook is held in request memory only. Unconfirmed and unprocessed normalized payloads are purged after seven days by the job runner. Imported payloads are cleared when their orders commit. History retains sanitized filenames, upload and confirmation actors, file size, counts, merchant references, row locations, errors, and order links. Customer details from rejected rows remain in the merchant's source workbook. Logs and audit event metadata omit uploaded customer details and cancellation text.

## Authorization and API

Order routes use selected membership, tenant-scoped queries, trusted-origin and session-bound CSRF on writes, and existing subscription gates. Viewers can read orders. Operators can create, import, edit and confirm. Managers and owners can additionally cancel and export. Administrative job visibility uses `platform.settings.manage`. See the [endpoint table](../api-documentation.md#phase-7-orders-and-workbook-endpoints).

## Verification

The additive migration deployed to the local development and test databases on MariaDB 11.8.9. Prisma 7.10.1 generated the client and validated the schema. Migration status reported six applied migrations, and both schema diffs reported no drift. The compiled job entry ran to completion against the local test database.

Both production builds, TypeScript checks and ESLint passed. Vite emitted the existing Zod comment-annotation warnings. The frontend bundle scan found no backend-only environment names or fixture secret values.

| Suite | Result |
| --- | --- |
| Backend foundation | 10 passed |
| MariaDB foundation | 1 passed |
| Authentication | 11 passed |
| Tenancy and platform roles | 8 passed |
| Onboarding | 6 passed |
| Billing against MariaDB | 12 passed |
| Orders and imports against MariaDB | 8 passed, including 7 nested cases |
| Frontend API client | 5 passed |
| Chrome end to end | 16 passed, 0 skipped |

MariaDB checks included exact totals, field errors, COD, idempotency, competing edits, tenant and role boundaries, bulk rollback, filtering, template mapping, multi-item workbook import, duplicate preview and confirmation, text-cell exports, file bounds, leases, late duplicates, expired previews and access changes. The XLSX outputs were read back and checked with ExcelJS. The backend production dependency audit reported zero advisories after pinning ExcelJS's transitive UUID package to a patched release. [UUID release notes](https://github.com/uuidjs/uuid/releases/tag/v11.1.1)

Chrome tested the built frontend against Express and MariaDB. It verified manual draft creation, editing, confirmation, filtering and viewer denials, then downloaded the template, uploaded a workbook, inspected validation, imported the accepted orders and downloaded errors. The complete Phase 1–6 browser set passed, including the two isolated billing fixture cases. All earlier backend regression suites passed. Razorpay Test Mode and hosted staging retain the verification status documented in the [Phase 6 report](phase-6.md).

## Limitations and release scope

Phase 7 accepts plain `.xlsx` workbooks. It preserves row references and error messages in failed sheets. Correct the original workbook using those references. Current order source data and audit history remain in MariaDB. Hostinger cron scheduling, ingress limits and desktop Excel testing remain pending. The full backend dependency installation reported nine high-severity development dependency advisories. The shared processor needs to run for larger imports and expired-preview cleanup. Phase 8 requires explicit approval.
