# Phase 10 — Shipping labels, PDF generation and printing

## Implementation

The merchant Labels workspace covers individual and bulk requests, generation results, history, status and type filters, pagination, PDF download and printing. Request size is capped at 20 shipments. Every selection is checked separately against the active business and confirmed booking. Batch results keep submission order and distinguish ready, pending and unsuccessful items. Completed batches are available as a ZIP with the successful PDFs and a `summary.csv` that records every outcome, including rejected items. [Labels workspace](../../frontend/src/pages/shipments/Labels.tsx)

The admin workspace shows request volume, unavailable and expired labels, pending batches and jobs, failed jobs, storage errors, provider response failures and capability verification. The existing `platform.couriers.manage` permission protects the screen and retry controls. The platform API has no route that returns PDF contents or recipient details. A tenant needs `labels.read` for history, `labels.create` to request work and `labels.print` to retrieve a PDF or archive. Download, print intent, generation, expiry and tenant and platform retries record auditable events.

| Route under `/api/v1` | Operation |
| --- | --- |
| `GET /tenants/:tenantId/labels/shipments` | Confirmed shipments and per-type availability |
| `GET /tenants/:tenantId/labels` | Paginated label history |
| `POST /tenants/:tenantId/labels/batches` | Idempotent single or bulk request |
| `GET /tenants/:tenantId/labels/batches` | Paginated batch history |
| `GET /tenants/:tenantId/labels/batches/:batchId` | Ordered batch results |
| `GET /tenants/:tenantId/labels/batches/:batchId/archive` | Authorized ZIP and failure summary |
| `GET /tenants/:tenantId/labels/:labelId/file` | Authorized PDF attachment |
| `POST /tenants/:tenantId/labels/:labelId/print` | Record an authorized print request |
| `POST /tenants/:tenantId/labels/:labelId/retry` | Requeue an eligible tenant label |
| `GET /platform/labels` and `GET /platform/labels/failed` | Monitoring and failed jobs |
| `POST /platform/labels/:labelId/retry` | Audit and requeue eligible platform work |

## Data, provenance and private storage

The [migration](../../backend/prisma/migrations/20261123120000_shipping_labels/migration.sql) appends the `LABEL_GENERATE` job kind and readiness marker 9. The existing shipment and booking rows retain their formats and contents.

| Table | Purpose |
| --- | --- |
| `shipping_labels` | Type and format, status, scoped booking and user, safe filename, MIME type, bytes, page dimensions, provider expiry and bounded metadata |
| `shipping_label_assets` | Encrypted PDF bytes and source filename, keyed to the specific tenant and label |
| `label_batches` | Request key, content digest, actor and document type |
| `label_batch_items` | Original request position, tenant-bound label or generic eligibility rejection |

The confirmed booking snapshot provides the recipient, delivery address, booked order reference, PIN, payment type and COD amount. The shipment provides its confirmed AWB, provider reference and weight. Frozen shipment item lines supply quantities and the product summary. Tenant data provides the merchant name and optional contact. The merchant can select Slate or Teal and omit contact, recipient phone and product details. Recipient phone is off by default. The QR contains only the internal shipment UUID with a merchant-specific prefix. Return addresses and uploaded logos require a verified sender profile or private branding asset, which is currently unavailable. The merchant name supplies the branding fallback.

MariaDB `MEDIUMBLOB` is the persistent file store. No public file path, filesystem token, or object-storage account is required. AES-256-GCM binds each asset to the tenant ID, label ID and key version. The API and worker take an independent key from private backend configuration. They can read the previous key during rotation. Downloads are authorized and checked for existence, state, expiry, MIME type and integrity before delivery. Filenames are application-generated. The original provider filename, when safe, is retained inside the encrypted envelope.

PDFs are limited to 512 KiB, with an eight-page maximum for official PDFs. They expire after 30 days or sooner when the provider supplies an earlier expiry. The API refuses expired content before asynchronous purge, which removes the encrypted asset and preserves scoped history. A staged deployment must verify applicable retention and backup requirements, current database quota and packet size, backed-up encryption keys, and access after a restart. Hostinger publishes shared-hosting database quotas and packet limits. The actual account and staging persistence have yet to be verified. [Hostinger parameters and limits](https://www.hostinger.com/support/6976044-parameters-and-limits-of-hosting-plans-in-hostinger/)

## Paper and printing

| Merchant format | Paper dimensions | Measured PDF dimensions |
| --- | --- | --- |
| A4 | 210 × 297 mm | 595.28 × 841.89 pt |
| Thermal 4 × 6 | 4 × 6 in | 288.00 × 432.00 pt |
| Thermal 100 × 150 | 100 × 150 mm | 283.46 × 425.20 pt |

Each shipment occupies one page. The A4 layout centers a bordered label, and a thermal label uses the configured physical page with printer margins. Required text wraps. Documents that cannot fit or use unsupported glyphs fail with an explicit status. Latin, extended Latin and Devanagari font subsets are embedded. The generated document visibly identifies itself as a merchant label. Courier PDFs retain their original dimensions and bytes after validation.

The Print PDF action opens the authorized file in the browser PDF viewer and records print intent. Use the matching paper size and Actual size in the viewer. Physical feeding, margin offsets and print completion depend on the printer and its driver. The Chrome checks covered the PDF viewer workflow. Physical A4 and thermal output remain unverified.

## Official provider verification

Public documentation was reviewed on 23 November 2026. No authorized credentials, account-specific label contract or live sandbox access were available for any of the eight couriers. All eight production label integrations remain `UNVERIFIED`, with zero activated label adapters. Controlled adapter tests are local validation of the application flow.

| Provider and official evidence | Documented capability and identifiers | Format, access and remaining blockers |
| --- | --- | --- |
| Delhivery B2C. [API catalog](https://one.delhivery.com/developer-portal/documents/b2c/), [integration FAQ](https://one.delhivery.com/developer-portal/document/b2c/detail/faq), [staging portal](https://help.delhivery.com/docs/client-developer-portal-1) | Shipping Label and Package Slip lookup/generation are documented for one manifested waybill per request. The FAQ also describes a PDF-link workflow. | JSON packing slip and PDF options are documented. Staging and live use separate account tokens. Confirm accepted PDF response, exact document host and expiry, the account-specific retrieval rules, and a manifested test waybill before enablement. |
| DTDC. [Enterprise logistics](https://www.dtdc.com/b2b-enterprise/), [support guide](https://www.dtdc.com/support-service-guide/) | Public enterprise and consignment tracking materials identify the AWB. The corresponding label generation or retrieval API remains unconfirmed. | Need the partner label contract, supported identifiers and formats, sandbox access, authentication, and expiry or regeneration terms. |
| Shree Maruti. [InnoFulfill](https://shreemaruti.com/innofulfill/) | The public product FAQ describes merchant printing and custom REST integrations. Official label generation and retrieval interfaces remain unconfirmed. | Need the product-specific contract, required booking identifiers, returned formats, sandbox and authentication, and expiry or reprint terms. |
| Ekart. [Technical integration FAQ](https://www.ekartlogistics.in/faq) | The public FAQ describes AWB generation and partner onboarding for API documentation. Label generation and retrieval remain unconfirmed for the intended API. | Need the partner specification, required identifier, PDF or printer formats, sandbox and authentication, and download/reprint terms. |
| Shadowfax Forward. [Label and POD](https://developer.shadowfax.in/docs/forward-logistics/label-and-pod), [Forward API reference](https://developer.shadowfax.in/docs/api/forward-logistics) | Label generation accepts one AWB for eligible Marketplace or Warehouse orders before pickup. The response contains a downloadable URL. | PDF and PRN are documented, with a two-day URL lifetime. Staging and token or OAuth2 access are documented. Need partner credentials, the exact authorized storage hostname, eligible test bookings and documented reissue or lookup behavior. |
| Blue Dart. [Business integrations](https://api.bluedart.com/business-integrations), [Dart technology](https://api.bluedart.com/dart-technology) | Blue Dart documents ShipDart shipping workflows and waybill generation. A label-specific generation or retrieval API for the intended account remains unconfirmed. | Need a registered account and current product specification, approved format, identifiers, sandbox, authentication and regeneration or expiry rules. |
| India Post. [Contractual parcel](https://www.indiapost.gov.in/mailproducts/premiumservices/businessparcel), [bulk Speed Post FAQs](https://www.indiapost.gov.in/speedpost/faqs), [Parcel Operations Manual](https://indiapost.gov.in/VAS/Pages/News/IP_29062022_Parcel%20Operation%20Manual.pdf) | Contractual parcel and postal barcode handling are documented. API label generation and retrieval for the intended account remain unconfirmed. | Need the contractual API specification, consignment identifier requirements, format, sandbox access, authentication and expiry/reprint terms. |
| TrackCourier.io. [API documentation](https://api.trackcourier.io/docs) | Published services cover tracking and proof of delivery. An official shipping label operation is unavailable in the published contract. | Test webhook features and API-key authentication relate to tracking. No label contract, label identifiers or sandbox are documented. The existing tracking-only policy applies. |

## Security and job behavior

- Tenant composite foreign keys and selected-business permissions bind shipment, label, batch and asset. Rejected cross-tenant or missing selections return a generic eligibility code. Batch replay reuses the same request and matching per-shipment variants. Per-item jobs, metadata and audit rows commit with the batch.
- The official label path requires a confirmed booking, matching AWB and provider reference, active assignment and original credential, dated capability evidence and a registered adapter for the environment. An official request stays official even when a courier is unavailable.
- Approved adapters can return PDF bytes or a bounded HTTPS artifact. URL retrieval requires a code-owned exact hostname, publicly routable IPv4 DNS results, TLS verification against the approved name, a pinned address, no redirects, PDF content type and a byte limit. Signed query strings are sent only to the approved host. They are excluded from database metadata, API responses and logs.
- The PDF parser rejects broken structure, oversized files, empty content, unsupported dimensions, encryption, active actions, forms, embedded files and annotations. Browser responses set an attachment disposition, `private, no-store`, `nosniff` and `no-referrer`.
- The shared MariaDB worker claims one job per eligible label with a 60-second lease. Writes are fenced to the current lease and tenant lock. Retryable safe failures use exponential backoff from 30 seconds with a one-hour cap and up to eight claims. A provider operation that might have taken effect records dispatch before the call. On a timeout, only a documented lookup under the original adapter contract can reconcile it. Other uncertain results require platform review. Completed label variants remain reusable until expiry.

## Hostinger deployment and scheduling

Use Node.js 24, the same private label key configuration for the API and worker, and the corresponding isolated MariaDB database for each environment. Configure `LABEL_ENCRYPTION_KEY_ID` and `LABEL_ENCRYPTION_KEY` together. Supply the optional `LABEL_PREVIOUS_KEY_ID` and `LABEL_PREVIOUS_KEY` while older assets still require the previous key. Apply the migration before starting the API and worker. Keep both environments and database backups private.

From the project root, `npm --prefix backend run build` builds the worker and `npm --prefix backend run jobs:process` runs it once. The same worker purges up to 20 expired labels, reconciles up to 20 dead label jobs and claims up to 20 jobs across existing phases within the 45-second dispatch window. The proposed Hostinger schedule is `*/5 * * * *` UTC. Adapt the account and deployed domain to hPanel. [Hostinger Node.js cron documentation](https://www.hostinger.com/support/how-to-run-cron-jobs-for-node-js-websites-at-hostinger/)

```sh
/opt/alt/alt-nodejs24/root/bin/node --env-file=/home/u123456789/domains/api.example.com/hbuilds/config/.env /home/u123456789/domains/api.example.com/hbuilds/current/nodejs/dist/scripts/process-billing.js
```

No production deployment, production migration or live cron change was performed.

## Verification

Prisma 7.10.1 validated the schema and generated the client. MariaDB 11.8.9 applied the additive migration to `shipping_foundation_dev` and `shipping_foundation_test`. Each recorded nine migrations. On both databases `npm run db:migrate:status` reported up to date and `prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code` returned no differences.

| Command in the respective application directory | Result |
| --- | --- |
| Backend `npm run build` and `tsc --noEmit` | Passed |
| Frontend `npm run build` and `npm run typecheck` | Passed. Rollup removed two misplaced annotations in the existing Zod dependency. |
| Backend and frontend `npm run lint` | Passed |
| Backend `npm test` | 14 passed, including 10 foundation checks and four Phase 10 PDF, storage and provider URL checks |
| Backend `npm run test:db` | 1 passed |
| Backend `npm run test:auth` | 11 passed |
| Backend `npm run test:tenancy` | 8 passed |
| Backend `npm run test:onboarding` | 6 passed |
| Backend `npm run test:billing` | 12 passed |
| Backend `npm run test:orders` | 8 passed |
| Backend `npm run test:shipments` | 8 passed |
| Backend `npm run test:tracking` | 7 passed |
| Backend `npm run test:labels` | 6 passed, including five nested Express and MariaDB cases |
| Backend `npm run jobs:process` | Compiled worker exited successfully against the loopback test database with configured label encryption |
| Frontend `npm test` | 5 passed |
| Frontend `npm run test:browser -- --workers=1 --timeout=90000 --trace=retain-on-failure` | All 18 Phase 1–9 regressions passed. The first Phase 10 case stopped on its dropdown locator. |
| Frontend `npm run test:browser -- --workers=1 --timeout=90000 --trace=retain-on-failure --grep "merchant labels can be created"` | The Phase 10 Chrome workflow passed after switching the test to the combobox's accessible role. |
| Backend `npm audit --omit=dev --json` | Zero findings after a scoped override installs patched Effect 3.22.1 for Prisma Config. Prisma remains on the approved 7.10.1 release. [Effect advisory](https://github.com/advisories/GHSA-7589-6fvf-x4pw) |

The Phase 10 integration suite confirmed concurrent requests and queue claims, status and file authorization, path rejection, ZIP ordering and partial failures, encrypted ownership and integrity, expiry and purge, official document provenance, unsafe URL rejection, bounded backoff and safe reconciliation. Provider credentials and recipient details stayed out of API logs and monitoring responses.

The PDF suite emitted four fictional review files with `LABEL_PDF_REVIEW=1`. From the repository root, `python backend/tests/verify-label-render.py` independently parsed and rasterized those files using PyMuPDF. It verified one page in each file, required fields, text inside the page boundaries and the exact internal QR payload from every raster using OpenCV. All four renders were visually inspected, including the Devanagari thermal sample. PyMuPDF, OpenCV, NumPy and Pillow are review dependencies for this script and do not run in the production app.

The browser runs used the built frontend and real Express endpoints with `PLAYWRIGHT_CHANNEL=chrome`, the isolated `TEST_DATABASE_URL`, and `BILLING_BROWSER_FIXTURE=1`, `COURIER_BROWSER_FIXTURE=1`, `TRACKING_BROWSER_FIXTURE=1` and `LABEL_BROWSER_FIXTURE=1`. The new workflow verified the unavailable courier state, an A4 request and download, opening the PDF for printing, two 100 × 150 mm labels in one batch, ZIP download, history, admin monitoring and viewer restrictions.

## Remaining verification

Authorized provider verification and account-specific label retrieval and recovery rules remain outstanding for all eight providers. Hostinger staging access, managed MariaDB quotas and persistence across a hosted restart, the shared cron process and physical printer output remain unverified. The workspace lacks Git metadata, so a tracked diff was unavailable.
