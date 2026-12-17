import ExcelJS from "exceljs";
import type { BillingJob, Prisma, PrismaClient, SettlementImport } from "../../generated/prisma/client.js";
import { ApiError } from "../../middleware/errors.js";
import { failJob, finishJob } from "../billing/jobs.js";
import { schedule } from "../billing/subscriptions.js";
import { auditTenant, pageOf, type PageQuery, type TenantActor } from "../tenancy/scope.js";
import { formatMinor, parseMoney, type FinancialTx } from "./amounts.js";
import { recordRemittance } from "./reconciliation.js";

const maxBytes = 10 * 1024 * 1024;
const maxRows = 5_000;
const retentionMs = 7 * 86_400_000;
const queueKey = (id: string) => `financial-import:${id}`;
const expiryKey = (id: string) => `financial-import-expiry:${id}`;

export type StatementRow = {
  row: number;
  awb: string;
  externalReference: string | null;
  grossAmount: string;
  deductionAmount: string;
  currency: string;
  reportedAt: Date;
  evidenceRef: string;
  idempotencyKey: string;
  errors: string[];
};

export type StatementCandidate = StatementRow & { payload: Prisma.InputJsonObject };

function cell(value: unknown) {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "object" && "text" in value) return String((value as { text?: unknown }).text ?? "").trim();
  return String(value).trim();
}

function parseCsv(bytes: Buffer) {
  const text = bytes.toString("utf8").replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let current = "";
  let quoted = false;
  let row: string[] = [];
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (char === '"') {
      if (quoted && text[index + 1] === '"') { current += '"'; index++; } else quoted = !quoted;
    } else if (char === "," && !quoted) { row.push(current.trim()); current = ""; }
    else if ((char === "\n" || char === "\r") && !quoted) {
      if (char === "\r" && text[index + 1] === "\n") index++;
      row.push(current.trim()); current = "";
      if (row.some(Boolean)) rows.push(row);
      row = [];
    } else current += char;
  }
  if (current || row.length) { row.push(current.trim()); rows.push(row); }
  return rows;
}

async function parseRows(bytes: Buffer, filename: string, contentType: string) {
  if (bytes.length === 0) throw new ApiError(422, "SETTLEMENT_FILE_EMPTY", "Choose a settlement statement to upload.");
  if (bytes.length > maxBytes) throw new ApiError(413, "SETTLEMENT_FILE_TOO_LARGE", "The settlement statement exceeds the 10 MB limit.");
  let rows: string[][];
  if (/\.csv$/i.test(filename) || contentType === "text/csv") rows = parseCsv(bytes);
  else if (/\.xlsx$/i.test(filename) || contentType === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet") {
    const workbook = new ExcelJS.Workbook();
    try { await workbook.xlsx.load(bytes as never); } catch { throw new ApiError(422, "SETTLEMENT_FILE_INVALID", "Upload a readable CSV or XLSX statement."); }
    const sheet = workbook.worksheets[0];
    if (!sheet) throw new ApiError(422, "SETTLEMENT_FILE_EMPTY", "The settlement workbook has no worksheet.");
    rows = [];
    sheet.eachRow({ includeEmpty: false }, (entry) => rows.push((entry.values as unknown[]).slice(1).map(cell)));
  } else throw new ApiError(415, "SETTLEMENT_FILE_TYPE_UNSUPPORTED", "Upload a CSV or XLSX settlement statement.");
  if (rows.length < 2) throw new ApiError(422, "SETTLEMENT_FILE_EMPTY", "The settlement statement must include a header and at least one row.");
  if (rows.length > maxRows + 1) throw new ApiError(413, "SETTLEMENT_FILE_TOO_LARGE", "The settlement statement contains too many rows.");
  return rows;
}

const headerKey = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");
function columns(headers: string[]) {
  const map = new Map(headers.map((value, index) => [headerKey(value), index]));
  const find = (...names: string[]) => names.map(headerKey).map((name) => map.get(name)).find((index) => index !== undefined);
  const awb = find("awb", "waybill", "trackingnumber", "tracking");
  const gross = find("grossamount", "amount", "codamount", "remittanceamount", "remittance");
  if (awb === undefined || gross === undefined) throw new ApiError(422, "SETTLEMENT_COLUMNS_INVALID", "The statement needs AWB and remittance amount columns.");
  return { awb, gross, deduction: find("deductionamount", "deduction", "charges", "fees"), currency: find("currency", "ccy"),
    external: find("externalreference", "referenceno", "settlementreference", "transactionid"), reported: find("reportedat", "settledat", "settlementdate", "date"), evidence: find("evidenceref", "statementreference", "statement") };
}

function statementDate(value: string) {
  const parsed = new Date(value || new Date().toISOString());
  return Number.isNaN(parsed.valueOf()) ? null : parsed;
}

export async function parseStatement(bytes: Buffer, filename: string, contentType: string, providerId: string) {
  const rows = await parseRows(bytes, filename, contentType);
  const column = columns(rows[0] ?? []);
  const candidates: StatementCandidate[] = [];
  const seen = new Set<string>();
  for (let index = 1; index < rows.length; index++) {
    const source = rows[index] ?? [];
    const awb = (source[column.awb] ?? "").trim();
    const gross = (source[column.gross] ?? "").trim();
    const deduction = column.deduction === undefined ? "0" : (source[column.deduction] ?? "0").trim() || "0";
    const externalReference = column.external === undefined ? null : (source[column.external] ?? "").trim() || null;
    const currency = column.currency === undefined ? "INR" : (source[column.currency] ?? "INR").trim().toUpperCase() || "INR";
    const reportedAt = statementDate(column.reported === undefined ? "" : source[column.reported] ?? "");
    const evidenceRef = (column.evidence === undefined ? "" : (source[column.evidence] ?? "").trim()) || externalReference || `statement-row-${index}`;
    const errors: string[] = [];
    if (!awb || awb.length > 96) errors.push("AWB is required and must be at most 96 characters.");
    let amount = "0.00";
    let fee = "0.00";
    try { amount = formatMinor(parseMoney(gross)); } catch { errors.push("Remittance amount must be a non-negative value with at most two decimal places."); }
    try { fee = formatMinor(parseMoney(deduction)); } catch { errors.push("Deduction must be a non-negative value with at most two decimal places."); }
    if (parseMoney(amount) < parseMoney(fee)) errors.push("Deduction cannot exceed remittance amount.");
    if (!/^[A-Z]{3}$/.test(currency)) errors.push("Currency must be a three-letter code.");
    if (!reportedAt) errors.push("Settlement date is invalid.");
    const idempotencyKey = `statement:${providerId}:${externalReference ?? `${awb}|${reportedAt?.toISOString() ?? "invalid"}|${amount}|${fee}`}`;
    if (seen.has(idempotencyKey)) errors.push("This remittance occurs more than once in the statement.");
    seen.add(idempotencyKey);
    const payload = { awb, externalReference, grossAmount: amount, deductionAmount: fee, currency,
      reportedAt: reportedAt?.toISOString() ?? null, evidenceRef, idempotencyKey } satisfies Prisma.InputJsonObject;
    candidates.push({ row: index + 1, awb, externalReference, grossAmount: amount, deductionAmount: fee, currency,
      reportedAt: reportedAt ?? new Date(0), evidenceRef, idempotencyKey, errors, payload });
  }
  return candidates;
}

function importKey(tenantId: string, id: string) { return { tenantId_id: { tenantId, id } }; }

export async function prepareImport(db: FinancialTx, actor: TenantActor, tenantId: string, providerId: string,
  file: { filename: string; contentType: string; digest: string; fileSize: number }, candidates: StatementCandidate[]) {
  const now = new Date();
  const existing = await db.settlementImport.findUnique({ where: { tenantId_providerId_digest: { tenantId, providerId, digest: file.digest } } });
  if (existing && existing.state !== "EXPIRED" && existing.expiresAt > now) return existing;
  const valid = candidates.filter((row) => row.errors.length === 0);
  const invalid = candidates.length - valid.length;
  const duplicate = candidates.filter((row) => row.errors.some((error) => error.includes("more than once"))).length;
  const row = existing ? await db.settlementImport.update({ where: importKey(tenantId, existing.id), data: {
    ...file, state: "PREVIEW", errorCode: null, confirmedBy: null, confirmedAt: null, rowCount: candidates.length,
    validRows: valid.length, invalidRows: invalid, duplicateRows: duplicate, importedRows: 0, expiresAt: new Date(now.valueOf() + retentionMs), createdAt: now,
  } }) : await db.settlementImport.create({ data: {
    tenantId, providerId, uploadedBy: actor.userId, ...file, rowCount: candidates.length, validRows: valid.length, invalidRows: invalid,
    duplicateRows: duplicate, expiresAt: new Date(now.valueOf() + retentionMs), state: "PREVIEW",
  } });
  if (existing) await db.settlementImportRow.deleteMany({ where: { tenantId, importId: row.id } });
  await db.settlementImportRow.createMany({ data: candidates.map((candidate) => ({ tenantId, importId: row.id, row: candidate.row,
    state: candidate.errors.length ? (candidate.errors.some((error) => error.includes("more than once")) ? "DUPLICATE" : "INVALID") : "VALID",
    awb: candidate.awb || null, externalReference: candidate.externalReference, grossAmount: candidate.grossAmount, deductionAmount: candidate.deductionAmount,
    currency: candidate.currency, reportedAt: candidate.reportedAt.valueOf() ? candidate.reportedAt : null, evidenceRef: candidate.evidenceRef,
    payload: candidate.payload, errors: candidate.errors.length ? candidate.errors : undefined })) });
  await schedule(db, "FINANCIAL_STALE", row.id, expiryKey(row.id), row.expiresAt);
  await auditTenant(db, actor, tenantId, "FINANCIAL_STATEMENT_PREVIEWED", { importId: row.id, providerId, rowCount: row.rowCount, validRows: row.validRows, invalidRows: row.invalidRows, duplicateRows: row.duplicateRows });
  return row;
}

export async function importView(db: FinancialTx, row: SettlementImport) {
  const job = await db.billingJob.findUnique({ where: { dedupeKey: queueKey(row.id) }, select: { state: true, lastError: true } });
  return { id: row.id, providerId: row.providerId, filename: row.filename, fileSize: row.fileSize, rowCount: row.rowCount,
    validRows: row.validRows, invalidRows: row.invalidRows, duplicateRows: row.duplicateRows, importedRows: row.importedRows,
    state: job?.state === "DEAD" ? "FAILED" : row.expiresAt <= new Date() && row.state === "PREVIEW" ? "EXPIRED" : row.state,
    errorCode: row.errorCode ?? job?.lastError ?? null, createdAt: row.createdAt, confirmedAt: row.confirmedAt, expiresAt: row.expiresAt };
}

export async function importHistory(db: FinancialTx, tenantId: string, page: PageQuery) {
  const rows = await db.settlementImport.findMany({ where: { tenantId, ...(page.cursor ? { id: { gt: page.cursor } } : {}) },
    orderBy: { id: "asc" }, take: page.limit + 1 });
  const result = pageOf(rows, page.limit, (row) => row.id);
  return { ...result, items: await Promise.all(result.items.map((row) => importView(db, row))) };
}

export async function importRows(db: FinancialTx, tenantId: string, importId: string, page: PageQuery) {
  const rows = await db.settlementImportRow.findMany({ where: { tenantId, importId, ...(page.cursor ? { row: { gt: Number(page.cursor) } } : {}) },
    orderBy: { row: "asc" }, take: page.limit + 1, select: { row: true, state: true, awb: true, externalReference: true,
      grossAmount: true, deductionAmount: true, currency: true, reportedAt: true, evidenceRef: true, errors: true, remittanceId: true } });
  return pageOf(rows, page.limit, (row) => String(row.row));
}

export async function confirmImport(db: FinancialTx, actor: TenantActor, tenantId: string, id: string) {
  const row = await db.settlementImport.findUnique({ where: importKey(tenantId, id) });
  if (!row) throw new ApiError(404, "FINANCIAL_IMPORT_NOT_FOUND", "The settlement import was not found.");
  if (row.state === "PREVIEW" && row.expiresAt > new Date()) {
    if (!row.validRows) throw new ApiError(409, "FINANCIAL_IMPORT_NO_VALID_ROWS", "The statement has no valid rows to confirm.");
    await db.settlementImport.update({ where: importKey(tenantId, id), data: { state: "CONFIRMED", confirmedBy: actor.userId, confirmedAt: new Date() } });
    await schedule(db, "FINANCIAL_IMPORT", id, queueKey(id));
    await auditTenant(db, actor, tenantId, "FINANCIAL_STATEMENT_CONFIRMED", { importId: id, rows: row.validRows });
  }
  if (row.state === "EXPIRED") throw new ApiError(409, "FINANCIAL_IMPORT_EXPIRED", "Upload the statement again to refresh its preview.");
  return db.billingJob.findUnique({ where: { dedupeKey: queueKey(id) }, select: { id: true } });
}

export async function runFinancialImportJob(db: PrismaClient, work: BillingJob) {
  try {
    const entry = await db.settlementImport.findUnique({ where: { id: work.subjectId }, select: { tenantId: true } });
    await finishJob(db, work, entry?.tenantId, async (tx) => {
      if (!entry) return;
      const current = await tx.settlementImport.findUnique({ where: { id: work.subjectId } });
      if (!current || current.state !== "CONFIRMED") return;
      const rows = await tx.settlementImportRow.findMany({ where: { tenantId: entry.tenantId, importId: current.id, state: "VALID" }, orderBy: { row: "asc" }, take: maxRows });
      let imported = 0;
      for (const row of rows) {
        const reportedAt = row.reportedAt;
        if (!row.awb || !row.grossAmount || !row.currency || !reportedAt || !row.payload) continue;
        const value = row.payload as { externalReference?: string | null; idempotencyKey?: string; evidenceRef?: string };
        const remittance = await recordRemittance(tx, { tenantId: entry.tenantId, providerId: current.providerId, actorId: current.confirmedBy ?? current.uploadedBy,
          requestId: work.id, awb: row.awb, externalReference: value.externalReference ?? row.externalReference, idempotencyKey: value.idempotencyKey ?? `import:${current.id}:${row.row}`,
          grossAmount: row.grossAmount.toString(), deductionAmount: row.deductionAmount?.toString() ?? "0", currency: row.currency, reportedAt,
          evidenceRef: value.evidenceRef ?? row.evidenceRef ?? `${current.filename}:${row.row}`, source: "STATEMENT_UPLOAD", importId: current.id });
        await tx.settlementImportRow.update({ where: { tenantId_importId_row: { tenantId: entry.tenantId, importId: current.id, row: row.row } },
          data: { state: remittance.state === "MATCHED" ? "IMPORTED" : "UNMATCHED", remittanceId: remittance.id } });
        imported++;
      }
      await tx.settlementImport.update({ where: { id: current.id }, data: { importedRows: imported } });
    });
    return { ok: true as const };
  } catch (error) {
    return { ok: false as const, code: await failJob(db, work, error) };
  }
}

export async function expireFinancialImport(db: PrismaClient, work: BillingJob) {
  try {
    await finishJob(db, work, undefined, async (tx) => {
      const row = await tx.settlementImport.findUnique({ where: { id: work.subjectId } });
      if (row?.state === "PREVIEW" && row.expiresAt <= new Date()) await tx.settlementImport.update({ where: { id: row.id }, data: { state: "EXPIRED", errorCode: "PREVIEW_EXPIRED" } });
    });
    return { ok: true as const };
  } catch (error) {
    return { ok: false as const, code: await failJob(db, work, error) };
  }
}

