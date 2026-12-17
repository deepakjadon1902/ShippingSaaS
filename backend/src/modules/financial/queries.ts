import type { Prisma } from "../../generated/prisma/client.js";
import { ApiError } from "../../middleware/errors.js";
import { money, signedMoney } from "./amounts.js";

export type FinancialRange = { start?: Date; end?: Date };

export function range(from?: string, to?: string): FinancialRange {
  const start = from ? new Date(`${from}T00:00:00.000Z`) : undefined;
  const end = to ? new Date(`${to}T00:00:00.000Z`) : undefined;
  if (start && Number.isNaN(start.valueOf()) || end && Number.isNaN(end.valueOf())) throw new ApiError(422, "FINANCIAL_DATE_INVALID", "Use calendar dates in YYYY-MM-DD format.");
  if (start && end && end < start) throw new ApiError(422, "FINANCIAL_DATE_RANGE_INVALID", "The financial date range is invalid.");
  if (start && end && end.valueOf() - start.valueOf() > 366 * 86_400_000) throw new ApiError(422, "FINANCIAL_DATE_RANGE_TOO_LARGE", "Use a date range of at most 366 days.");
  return { start, end: end && new Date(end.valueOf() + 86_400_000) };
}

const decimals = { expectedAmount: true, collectedAmount: true, reportedAmount: true, receivedAmount: true,
  deductionAmount: true, discrepancyAmount: true } as const;

export function settlementView(row: {
  id: string; providerId: string; shipmentId: string; orderId: string; currency: string; expectedAmount: unknown; collectedAmount: unknown;
  reportedAmount: unknown; receivedAmount: unknown; deductionAmount: unknown; discrepancyAmount: unknown; status: string; lastReconciledAt: Date | null; settledAt: Date | null; createdAt: Date;
  provider?: { name: string } | null; shipment?: { awb: string; tracking: { status: string } | null } | null; order?: { merchantNumber: string } | null;
}) {
  return { id: row.id, providerId: row.providerId, providerName: row.provider?.name ?? null, shipmentId: row.shipmentId,
    awb: row.shipment?.awb ?? null, trackingStatus: row.shipment?.tracking?.status ?? "BOOKED", orderId: row.orderId,
    merchantNumber: row.order?.merchantNumber ?? null, currency: row.currency, expectedAmount: money(String(row.expectedAmount)),
    collectedAmount: row.collectedAmount === null ? null : money(String(row.collectedAmount)), reportedAmount: money(String(row.reportedAmount)),
    receivedAmount: money(String(row.receivedAmount)), deductionAmount: money(String(row.deductionAmount)),
    discrepancyAmount: signedMoney(String(row.discrepancyAmount)), status: row.status, lastReconciledAt: row.lastReconciledAt,
    settledAt: row.settledAt, createdAt: row.createdAt };
}

export function remittanceView(row: {
  id: string; tenantId: string; providerId: string; shipmentId: string | null; settlementId: string | null; source: string; state: string;
  verification: string; awb: string; externalReference: string | null; grossAmount: unknown; deductionAmount: unknown; currency: string;
  reportedAt: Date; evidenceRef: string; note: string | null; verifiedAt: Date | null; createdAt: Date;
  provider?: { name: string } | null; shipment?: { awb: string } | null; tenant?: { name: string } | null;
}) {
  return { id: row.id, tenantId: row.tenantId, tenantName: row.tenant?.name ?? null, providerId: row.providerId,
    providerName: row.provider?.name ?? null, shipmentId: row.shipmentId, settlementId: row.settlementId, source: row.source,
    state: row.state, verification: row.verification, awb: row.awb, externalReference: row.externalReference,
    grossAmount: money(String(row.grossAmount)), deductionAmount: money(String(row.deductionAmount)), currency: row.currency,
    reportedAt: row.reportedAt, evidenceRef: row.evidenceRef, note: row.note, verifiedAt: row.verifiedAt, createdAt: row.createdAt };
}

export async function financialSummary(db: Prisma.TransactionClient, filters: { tenantId?: string; providerId?: string; range?: FinancialRange }) {
  const where: Prisma.CodSettlementWhereInput = { tenantId: filters.tenantId, providerId: filters.providerId,
    ...(filters.range?.start || filters.range?.end ? { createdAt: { gte: filters.range.start, lt: filters.range.end } } : {}) };
  const [totals, statuses, providers, exceptions, remittances] = await Promise.all([
    db.codSettlement.aggregate({ where, _count: { _all: true }, _sum: { expectedAmount: true, reportedAmount: true, receivedAmount: true, deductionAmount: true, discrepancyAmount: true } }),
    db.codSettlement.groupBy({ by: ["status"], where, _count: { _all: true }, _sum: { expectedAmount: true, reportedAmount: true, receivedAmount: true, discrepancyAmount: true } }),
    db.codSettlement.groupBy({ by: ["providerId"], where, _count: { _all: true }, _sum: { expectedAmount: true, reportedAmount: true, receivedAmount: true, deductionAmount: true } }),
    db.financialException.count({ where: { tenantId: filters.tenantId, state: "OPEN", ...(filters.providerId ? { providerId: filters.providerId } : {}) } }),
    db.courierRemittance.count({ where: { tenantId: filters.tenantId, state: "UNMATCHED", ...(filters.providerId ? { providerId: filters.providerId } : {}) } }),
  ]);
  const providerIds = providers.map((row) => row.providerId);
  const providerNames = new Map((await db.courierProvider.findMany({ where: { id: { in: providerIds } }, select: { id: true, name: true } })).map((row) => [row.id, row.name]));
  const asMoney = (value: unknown) => value === null || value === undefined ? "0.00" : money(String(value));
  return {
    currency: "INR", count: totals._count._all, expected: asMoney(totals._sum.expectedAmount), reported: asMoney(totals._sum.reportedAmount),
    received: asMoney(totals._sum.receivedAmount), deductions: asMoney(totals._sum.deductionAmount), discrepancy: signedMoney(String(totals._sum.discrepancyAmount ?? 0)),
    openExceptions: exceptions, unmatchedRemittances: remittances,
    statuses: statuses.map((row) => ({ status: row.status, count: row._count._all, expected: asMoney(row._sum.expectedAmount), reported: asMoney(row._sum.reportedAmount), received: asMoney(row._sum.receivedAmount), discrepancy: signedMoney(String(row._sum.discrepancyAmount ?? 0)) })),
    providers: providers.map((row) => ({ providerId: row.providerId, providerName: providerNames.get(row.providerId) ?? "Unknown courier", count: row._count._all,
      expected: asMoney(row._sum.expectedAmount), reported: asMoney(row._sum.reportedAmount), received: asMoney(row._sum.receivedAmount), deductions: asMoney(row._sum.deductionAmount) })),
  };
}

export async function settlementList(db: Prisma.TransactionClient, filters: { tenantId?: string; providerId?: string; status?: string; range?: FinancialRange; cursor?: string; limit: number }) {
  const rows = await db.codSettlement.findMany({
    where: { tenantId: filters.tenantId, providerId: filters.providerId, status: filters.status as never,
      ...(filters.range?.start || filters.range?.end ? { createdAt: { gte: filters.range.start, lt: filters.range.end } } : {}),
      ...(filters.cursor ? { id: { gt: filters.cursor } } : {}) },
    orderBy: { id: "asc" },
    take: filters.limit + 1,
    select: {
      id: true, providerId: true, shipmentId: true, orderId: true, currency: true, ...decimals,
      status: true, lastReconciledAt: true, settledAt: true, createdAt: true,
      provider: { select: { name: true } },
      shipment: { select: { awb: true, tracking: { select: { status: true } } } },
      order: { select: { merchantNumber: true } },
    },
  });
  const items = rows.slice(0, filters.limit).map(settlementView);
  return { items, nextCursor: rows.length > filters.limit ? items.at(-1)?.id ?? null : null };
}

export async function settlementDetails(db: Prisma.TransactionClient, tenantId: string, id: string) {
  const row = await db.codSettlement.findFirst({ where: { tenantId, id }, select: { id: true, providerId: true, shipmentId: true, orderId: true,
    currency: true, ...decimals, status: true, lastReconciledAt: true, settledAt: true, createdAt: true, provider: { select: { name: true } },
    shipment: { select: { awb: true, tracking: { select: { status: true } } } }, order: { select: { merchantNumber: true } },
    remittances: { orderBy: { reportedAt: "asc" }, select: { id: true, tenantId: true, providerId: true, shipmentId: true, settlementId: true,
      source: true, state: true, verification: true, awb: true, externalReference: true, grossAmount: true, deductionAmount: true, currency: true,
      reportedAt: true, evidenceRef: true, note: true, verifiedAt: true, createdAt: true, provider: { select: { name: true } } } },
    exceptions: { orderBy: { createdAt: "desc" }, select: { id: true, kind: true, state: true, awb: true, expectedAmount: true, reportedAmount: true, currency: true, reason: true, resolution: true, createdAt: true, resolvedAt: true } },
    entries: { orderBy: { postedAt: "asc" }, select: { id: true, kind: true, direction: true, state: true, amount: true, currency: true, reason: true, postedAt: true } } } });
  if (!row) throw new ApiError(404, "FINANCIAL_SETTLEMENT_NOT_FOUND", "The COD settlement was not found.");
  return { ...settlementView(row), remittances: row.remittances.map(remittanceView), exceptions: row.exceptions.map((entry) => ({ ...entry,
    expectedAmount: entry.expectedAmount === null ? null : money(String(entry.expectedAmount)), reportedAmount: entry.reportedAmount === null ? null : money(String(entry.reportedAmount)) })),
    entries: row.entries.map((entry) => ({ ...entry, amount: money(String(entry.amount)) })) };
}

export async function remittanceList(db: Prisma.TransactionClient, filters: { tenantId?: string; providerId?: string; state?: string; cursor?: string; limit: number }) {
  const rows = await db.courierRemittance.findMany({ where: { tenantId: filters.tenantId, providerId: filters.providerId, state: filters.state as never, ...(filters.cursor ? { id: { gt: filters.cursor } } : {}) },
    orderBy: { id: "asc" }, take: filters.limit + 1, select: { id: true, tenantId: true, providerId: true, shipmentId: true, settlementId: true,
      source: true, state: true, verification: true, awb: true, externalReference: true, grossAmount: true, deductionAmount: true, currency: true,
      reportedAt: true, evidenceRef: true, note: true, verifiedAt: true, createdAt: true, provider: { select: { name: true } }, tenant: { select: { name: true } } } });
  const items = rows.slice(0, filters.limit).map(remittanceView);
  return { items, nextCursor: rows.length > filters.limit ? items.at(-1)?.id ?? null : null };
}

export async function exceptionList(db: Prisma.TransactionClient, filters: { tenantId?: string; state?: string; cursor?: string; limit: number }) {
  const rows = await db.financialException.findMany({ where: { tenantId: filters.tenantId, state: filters.state as never, ...(filters.cursor ? { id: { gt: filters.cursor } } : {}) },
    orderBy: { id: "asc" }, take: filters.limit + 1, select: { id: true, tenantId: true, providerId: true, shipmentId: true, remittanceId: true,
      settlementId: true, importId: true, kind: true, state: true, awb: true, expectedAmount: true, reportedAmount: true, currency: true,
      reason: true, resolution: true, createdAt: true, resolvedAt: true, tenant: { select: { name: true } } } });
  const items = rows.slice(0, filters.limit).map((row) => ({ ...row, expectedAmount: row.expectedAmount === null ? null : money(String(row.expectedAmount)), reportedAmount: row.reportedAmount === null ? null : money(String(row.reportedAmount)) }));
  return { items, nextCursor: rows.length > filters.limit ? items.at(-1)?.id ?? null : null };
}

export async function statementCsv(db: Prisma.TransactionClient, tenantId: string, filters: { providerId?: string; range?: FinancialRange }) {
  const rows = await db.codSettlement.findMany({ where: { tenantId, providerId: filters.providerId,
    ...(filters.range?.start || filters.range?.end ? { createdAt: { gte: filters.range.start, lt: filters.range.end } } : {}) }, take: 5001,
    orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { id: true, currency: true, expectedAmount: true, reportedAmount: true, receivedAmount: true,
      deductionAmount: true, discrepancyAmount: true, status: true, createdAt: true, shipment: { select: { awb: true } }, provider: { select: { name: true } }, order: { select: { merchantNumber: true } } } });
  if (rows.length > 5000) throw new ApiError(422, "FINANCIAL_EXPORT_LIMIT", "Narrow the filters to export at most 5,000 settlements.");
  const quote = (value: unknown) => `"${String(value ?? "").replaceAll('"', '""')}"`;
  return [
    ["Settlement ID", "Courier", "AWB", "Merchant order", "Currency", "COD expected", "Reported", "Received verified", "Deductions", "Discrepancy", "Status", "Recorded at"].map(quote).join(","),
    ...rows.map((row) => [row.id, row.provider.name, row.shipment.awb, row.order.merchantNumber, row.currency, money(String(row.expectedAmount)), money(String(row.reportedAmount)), money(String(row.receivedAmount)), money(String(row.deductionAmount)), signedMoney(String(row.discrepancyAmount)), row.status, row.createdAt.toISOString()].map(quote).join(",")),
  ].join("\r\n") + "\r\n";
}
