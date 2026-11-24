import { createHash } from "node:crypto";
import { Prisma, type BillingJob, type OrderImport, type PrismaClient } from "../../generated/prisma/client.js";
import { ApiError } from "../../middleware/errors.js";
import { failJob, finishJob } from "../billing/jobs.js";
import { schedule } from "../billing/subscriptions.js";
import { checkPermission, missing } from "../tenancy/permissions.js";
import { auditTenant, pageOf, tenantMembership, type PageQuery, type TenantActor } from "../tenancy/scope.js";
import { createOrder } from "./orders.js";
import { merchantKey, orderInput } from "./validation.js";
import { rowLocation, type Candidate, type Mapping } from "./workbook.js";

const retentionMs = 7 * 86_400_000;
const batch = 20;
const expiryKey = (id: string) => `import-expiry:${id}`;
const queueKey = (id: string) => `order-import:${id}`;
export const importKey = (tenantId: string, id: string) => ({ tenantId_id: { tenantId, id } });
export const fileDigest = (bytes: Buffer, mapping: Mapping) => createHash("sha256").update(bytes).update("\0")
  .update(JSON.stringify(Object.entries(mapping).sort(([a], [b]) => a.localeCompare(b)))).digest("hex");

async function oldUpload(db: Prisma.TransactionClient, tenantId: string, digest: string) {
  return db.orderImport.findUnique({ where: { tenantId_digest: { tenantId, digest } } });
}

export async function currentUpload(db: Prisma.TransactionClient, tenantId: string, digest: string) {
  const previous = await oldUpload(db, tenantId, digest);
  return previous && previous.state !== "EXPIRED" && (previous.state !== "PREVIEW" || previous.expiresAt > new Date()) ? previous : null;
}

export async function prepareImport(db: Prisma.TransactionClient, actor: TenantActor, tenantId: string,
  file: { filename: string; digest: string; fileSize: number }, { candidates, rowCount }: { candidates: Candidate[]; rowCount: number }): Promise<OrderImport> {
  const known = await oldUpload(db, tenantId, file.digest);
  const now = new Date();
  if (known && (known.state !== "EXPIRED" && (known.state !== "PREVIEW" || known.expiresAt > now))) return known;
  const counts = new Map<string, number>();
  for (const candidate of candidates) if (candidate.merchantNumber && rowLocation(candidate.row).sheet === "Orders") {
    const key = merchantKey(candidate.merchantNumber);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const prior = new Set((await db.order.findMany({ where: { tenantId, merchantKey: { in: [...counts.keys()] } },
    select: { merchantKey: true }, take: candidates.length })).map((row) => row.merchantKey));
  let validRows = 0;
  let invalidRows = 0;
  let duplicateRows = 0;
  const results = candidates.map((candidate) => {
    const merchant = candidate.merchantNumber && merchantKey(candidate.merchantNumber);
    const isOrder = rowLocation(candidate.row).sheet === "Orders";
    const duplicate = isOrder && merchant && ((counts.get(merchant) ?? 0) > 1 || prior.has(merchant));
    const state = duplicate ? "DUPLICATE" : candidate.payload ? "VALID" : "INVALID";
    if (state === "VALID") validRows++;
    else if (duplicate) duplicateRows++;
    else invalidRows++;
    const errors = duplicate ? [{ field: "merchantNumber", message: prior.has(merchant)
      ? "This business already has the merchant order number." : "The merchant order number appears more than once in the workbook." }, ...candidate.issues] : candidate.issues;
    return { row: candidate.row, merchantNumber: candidate.merchantNumber, state, payload: state === "VALID" ? candidate.payload : undefined,
      errors: errors.length ? errors.slice(0, 16).map(({ field, message }) => ({ field, message })) : undefined } satisfies Omit<Prisma.OrderImportRowCreateManyInput, "tenantId" | "importId">;
  });
  const details = { ...file, rowCount, validRows, invalidRows, duplicateRows, expiresAt: new Date(now.valueOf() + retentionMs) };
  const job = known ? await db.orderImport.update({ where: importKey(tenantId, known.id), data: { ...details, uploadedBy: actor.userId,
    state: "PREVIEW", errorCode: null, completedAt: null, confirmedBy: null, importedRows: 0, createdAt: now } }) :
    await db.orderImport.create({ data: { ...details, tenantId, uploadedBy: actor.userId } });
  if (known) await db.orderImportRow.deleteMany({ where: { tenantId, importId: job.id } });
  for (let offset = 0; offset < results.length; offset += 50) {
    await db.orderImportRow.createMany({ data: results.slice(offset, offset + 50).map((entry) => ({ ...entry, tenantId, importId: job.id })) });
  }
  await schedule(db, "ORDER_IMPORT", job.id, expiryKey(job.id), job.expiresAt);
  if (known) await db.billingJob.update({ where: { dedupeKey: expiryKey(job.id) }, data: { state: "QUEUED", runAt: job.expiresAt,
    attempts: 0, claimToken: null, leaseUntil: null, lastError: null } });
  await auditTenant(db, actor, tenantId, "ORDER_IMPORT_PREVIEWED", { importId: job.id, validRows, invalidRows, duplicateRows });
  return job;
}

export async function importById(db: Prisma.TransactionClient, tenantId: string, id: string) {
  const row = await db.orderImport.findUnique({ where: importKey(tenantId, id) });
  if (!row) throw missing();
  return row;
}

export async function confirmImport(db: Prisma.TransactionClient, actor: TenantActor, tenantId: string, id: string) {
  const row = await importById(db, tenantId, id);
  if (row.state === "PREVIEW") {
    if (row.expiresAt <= new Date()) throw new ApiError(409, "IMPORT_PREVIEW_EXPIRED", "Upload the workbook again to refresh its preview.");
    if (!row.validRows) throw new ApiError(409, "IMPORT_NO_VALID_ROWS", "The workbook has no valid orders to import.");
    await db.orderImport.update({ where: importKey(tenantId, id), data: { state: "QUEUED", confirmedBy: actor.userId } });
    await schedule(db, "ORDER_IMPORT", id, queueKey(id));
    await auditTenant(db, actor, tenantId, "ORDER_IMPORT_CONFIRMED", { importId: id, rows: row.validRows });
  }
  if (row.state === "EXPIRED") throw new ApiError(409, "IMPORT_PREVIEW_EXPIRED", "Upload the workbook again to refresh its preview.");
  const work = await db.billingJob.findUnique({ where: { dedupeKey: queueKey(id) }, select: { id: true } });
  return work?.id;
}

function accessFailure(error: unknown) {
  return error instanceof ApiError && ["TENANT_RESOURCE_NOT_FOUND", "TENANT_UNAVAILABLE", "PERMISSION_DENIED"].includes(error.code);
}

async function discardPending(db: Prisma.TransactionClient, entry: OrderImport, state: "EXPIRED" | "FAILED", errorCode: string, requestId: string) {
  const { count } = await db.orderImportRow.updateMany({ where: { tenantId: entry.tenantId, importId: entry.id, state: "VALID" },
    data: { payload: Prisma.DbNull, errors: [{ field: "order", message: "This row was not imported." }], state: "INVALID" } });
  await db.orderImport.update({ where: importKey(entry.tenantId, entry.id), data: { state, errorCode, completedAt: new Date(),
    validRows: { decrement: count }, invalidRows: { increment: count } } });
  await db.tenantAuditEvent.create({ data: { tenantId: entry.tenantId, actorId: entry.confirmedBy, requestId,
    action: `ORDER_IMPORT_${state}`, detail: { importId: entry.id, code: errorCode, importedRows: entry.importedRows } } });
}

export async function runOrderImportJob(db: PrismaClient, work: BillingJob) {
  try {
    const entry = await db.orderImport.findUnique({ where: { id: work.subjectId }, select: { tenantId: true } });
    const tenantId = entry?.tenantId;
    await finishJob(db, work, tenantId, async (tx) => {
      if (!tenantId) return;
      const row = await importById(tx, tenantId, work.subjectId);
      if (row.state === "COMPLETED" || row.state === "EXPIRED" || row.state === "FAILED") return;
      const now = new Date();
      if (now >= row.expiresAt) {
        await discardPending(tx, row, row.state === "PREVIEW" ? "EXPIRED" : "FAILED", "IMPORT_RETENTION_EXPIRED", work.id);
        return;
      }
      if (work.dedupeKey === expiryKey(row.id)) return row.expiresAt;
      if (!(row.state === "QUEUED" || row.state === "PROCESSING") || !row.confirmedBy) return;
      const userId = row.confirmedBy;
      try {
        const current = await tenantMembership(tx, userId, tenantId);
        checkPermission(current.permissions, "orders.create");
      } catch (error) {
        if (!accessFailure(error)) throw error;
        await discardPending(tx, row, "FAILED", "IMPORT_ACCESS_REVOKED", work.id);
        return;
      }
      let duplicates = 0;
      let imported = 0;
      const rows = await tx.orderImportRow.findMany({ where: { tenantId, importId: row.id, state: "VALID" },
        take: batch, orderBy: { row: "asc" } });
      for (const candidate of rows) {
        const where = { tenantId_importId_row: { tenantId, importId: row.id, row: candidate.row } };
        const valid = orderInput.parse(candidate.payload);
        try {
          const orderId = await createOrder(tx, { userId, requestId: work.id }, tenantId, valid, "EXCEL", "ORDER_IMPORTED");
          await tx.orderImportRow.update({ where, data: { orderId, state: "IMPORTED", payload: Prisma.DbNull } });
          imported++;
        } catch (error) {
          if (!(error instanceof ApiError) || error.code !== "MERCHANT_ORDER_EXISTS") throw error;
          await tx.orderImportRow.update({ where, data: { state: "DUPLICATE", payload: Prisma.DbNull,
            errors: [{ field: "merchantNumber", message: "An order with this number was created after the preview." }] } });
          duplicates++;
        }
      }
      const remaining = await tx.orderImportRow.findFirst({ where: { tenantId, importId: row.id, state: "VALID" }, select: { row: true } });
      await tx.orderImport.update({ where: importKey(tenantId, row.id), data: { state: remaining ? "PROCESSING" : "COMPLETED",
        validRows: { decrement: duplicates }, duplicateRows: { increment: duplicates }, importedRows: { increment: imported },
        ...(!remaining && { completedAt: now }) } });
      if (remaining) return now;
      await tx.tenantAuditEvent.create({ data: { tenantId, actorId: userId, requestId: work.id, action: "ORDER_IMPORT_COMPLETED",
        detail: { importId: row.id, importedRows: row.importedRows + imported, duplicateRows: row.duplicateRows + duplicates } } });
    });
    return { ok: true as const };
  } catch (error) {
    return { ok: false as const, code: await failJob(db, work, error) };
  }
}

export async function importView(db: Prisma.TransactionClient, row: OrderImport) {
  const job = row.state === "QUEUED" || row.state === "PROCESSING" ? await db.billingJob.findUnique({ where: { dedupeKey: queueKey(row.id) },
    select: { state: true, lastError: true } }) : null;
  const state = job?.state === "DEAD" ? "FAILED" : row.state === "PREVIEW" && row.expiresAt <= new Date() ? "EXPIRED" : row.state;
  return { id: row.id, filename: row.filename, fileSize: row.fileSize, rowCount: row.rowCount, validRows: row.validRows,
    invalidRows: row.invalidRows, duplicateRows: row.duplicateRows, importedRows: row.importedRows, state, errorCode: row.errorCode ?? job?.lastError ?? null,
    createdAt: row.createdAt, completedAt: row.completedAt, expiresAt: row.expiresAt };
}

export async function importHistory(db: Prisma.TransactionClient, tenantId: string, { cursor, limit }: PageQuery) {
  const point = cursor ? await importById(db, tenantId, cursor) : null;
  const rows = await db.orderImport.findMany({ where: { tenantId, ...(point ? { OR: [
    { createdAt: { lt: point.createdAt } }, { createdAt: point.createdAt, id: { lt: point.id } },
  ] } : {}) }, take: limit + 1, orderBy: [{ createdAt: "desc" }, { id: "desc" }] });
  const page = pageOf(rows, limit, (row) => row.id);
  return { ...page, items: await Promise.all(page.items.map((row) => importView(db, row))) };
}

export async function previewRows(db: Prisma.TransactionClient, tenantId: string, importId: string, after: number, limit: number, failedOnly = false) {
  await importById(db, tenantId, importId);
  const rows = await db.orderImportRow.findMany({ where: { tenantId, importId, row: { gt: after },
    ...(failedOnly && { state: { in: ["INVALID", "DUPLICATE"] } }) }, take: limit + 1,
    orderBy: { row: "asc" }, select: { row: true, merchantNumber: true, state: true, errors: true, orderId: true } });
  const page = pageOf(rows, limit, (row) => String(row.row));
  return { ...page, items: page.items.map((row) => ({ ...row, ...rowLocation(row.row) })) };
}
