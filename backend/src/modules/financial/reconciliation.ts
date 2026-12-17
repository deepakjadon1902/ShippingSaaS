import { randomUUID } from "node:crypto";
import type { BillingJob, CourierRemittance, CodSettlement, FinancialLedgerEntry, PrismaClient } from "../../generated/prisma/client.js";
import type { FinancialEntryDirection, FinancialExceptionKind, RemittanceSource, RemittanceState, RemittanceVerification } from "../../generated/prisma/enums.js";
import { ApiError } from "../../middleware/errors.js";
import { failJob, finishJob } from "../billing/jobs.js";
import { schedule } from "../billing/subscriptions.js";
import { auditTenant, type TenantActor } from "../tenancy/scope.js";
import { formatMinor, isPrismaConflict, parseMoney, type FinancialTx } from "./amounts.js";
import { emitNotification } from "../notifications/service.js";

type SettlementInput = {
  tenantId: string;
  providerId: string;
  shipmentId: string;
  orderId: string;
  currency: string;
  codAmount: string | null | undefined;
  actorId?: string;
  requestId?: string;
};

export const settlementKey = (tenantId: string, id: string) => ({ tenantId_id: { tenantId, id } });

export async function ensureCodSettlement(db: FinancialTx, input: SettlementInput) {
  const expected = input.codAmount === null || input.codAmount === undefined ? 0n : parseMoney(input.codAmount);
  if (expected <= 0n) return null;
  const current = await db.codSettlement.findUnique({ where: { tenantId_shipmentId: { tenantId: input.tenantId, shipmentId: input.shipmentId } } });
  if (current) return current;
  const settlement = await db.codSettlement.create({ data: {
    tenantId: input.tenantId, providerId: input.providerId, shipmentId: input.shipmentId, orderId: input.orderId,
    currency: input.currency, expectedAmount: formatMinor(expected),
  } });
  try {
    await db.financialLedgerEntry.create({ data: {
      tenantId: input.tenantId, settlementId: settlement.id, kind: "COD_EXPECTED", direction: "DEBIT",
      amount: formatMinor(expected), currency: input.currency, idempotencyKey: `cod-expected:${settlement.id}`,
      reason: "COD amount expected from the confirmed merchant order.", actorId: input.actorId,
    } });
  } catch (error) {
    if (!isPrismaConflict(error)) throw error;
  }
  return settlement;
}

async function exception(db: FinancialTx, input: {
  tenantId: string; providerId?: string; shipmentId?: string; settlementId?: string; remittanceId?: string; importId?: string;
  kind: FinancialExceptionKind; awb?: string; expectedAmount?: string; reportedAmount?: string; currency?: string; reason: string; actorId?: string;
}) {
  return db.financialException.create({ data: {
    tenantId: input.tenantId, providerId: input.providerId, shipmentId: input.shipmentId, settlementId: input.settlementId,
    remittanceId: input.remittanceId, importId: input.importId, kind: input.kind, awb: input.awb,
    expectedAmount: input.expectedAmount, reportedAmount: input.reportedAmount, currency: input.currency,
    reason: input.reason, createdById: input.actorId,
  } });
}

export type RemittanceInput = {
  tenantId: string;
  providerId: string;
  actorId: string;
  requestId: string;
  awb: string;
  externalReference?: string | null;
  idempotencyKey: string;
  grossAmount: string;
  deductionAmount?: string;
  currency: string;
  reportedAt: Date;
  evidenceRef: string;
  source: RemittanceSource;
  note?: string;
  importId?: string;
};

export async function recordRemittance(db: FinancialTx, input: RemittanceInput) {
  const gross = parseMoney(input.grossAmount);
  const deduction = parseMoney(input.deductionAmount ?? "0");
  if (gross <= 0n || deduction > gross) throw new ApiError(422, "INVALID_REMITTANCE_AMOUNT", "The remittance and deduction amounts are invalid.");
  const existing = await db.courierRemittance.findUnique({ where: {
    tenantId_providerId_idempotencyKey: { tenantId: input.tenantId, providerId: input.providerId, idempotencyKey: input.idempotencyKey },
  } });
  if (existing) return existing;
  const duplicateReference = input.externalReference ? await db.courierRemittance.findFirst({ where: {
    tenantId: input.tenantId, providerId: input.providerId, externalReference: input.externalReference,
  }, select: { id: true } }) : null;
  const awbKey = input.awb.trim().toUpperCase();
  const shipment = await db.shipment.findFirst({ where: { tenantId: input.tenantId, providerId: input.providerId, awbKey },
    select: { id: true, orderId: true, currency: true, order: { select: { paymentMode: true, codAmount: true, currency: true } } } });
  let settlement: CodSettlement | null = null;
  let state: RemittanceState = "MATCHED";
  if (!shipment) {
    state = "UNMATCHED";
  } else if (shipment.order.paymentMode !== "COD" || !shipment.order.codAmount || parseMoney(shipment.order.codAmount) <= 0n) {
    state = "DISPUTED";
  } else if (shipment.currency !== input.currency || shipment.order.currency !== input.currency) {
    state = "DISPUTED";
  } else {
    settlement = await ensureCodSettlement(db, { tenantId: input.tenantId, providerId: input.providerId, shipmentId: shipment.id,
      orderId: shipment.orderId, currency: input.currency, codAmount: shipment.order.codAmount.toString(), actorId: input.actorId, requestId: input.requestId });
  }
  let remittance;
  try {
    remittance = await db.courierRemittance.create({ data: {
      tenantId: input.tenantId, providerId: input.providerId, shipmentId: shipment?.id, settlementId: settlement?.id, importId: input.importId,
      source: input.source, state, awb: input.awb.trim(), externalReference: input.externalReference || null,
      idempotencyKey: input.idempotencyKey, grossAmount: formatMinor(gross), deductionAmount: formatMinor(deduction), currency: input.currency,
      reportedAt: input.reportedAt, evidenceRef: input.evidenceRef, note: input.note, createdById: input.actorId,
    } });
  } catch (error) {
    if (!isPrismaConflict(error)) throw error;
    return db.courierRemittance.findUniqueOrThrow({ where: {
      tenantId_providerId_idempotencyKey: { tenantId: input.tenantId, providerId: input.providerId, idempotencyKey: input.idempotencyKey },
    } });
  }
  if (!shipment) {
    await exception(db, { tenantId: input.tenantId, providerId: input.providerId, remittanceId: remittance.id, importId: input.importId,
      kind: "UNKNOWN_AWB", awb: input.awb.trim(), reportedAmount: formatMinor(gross), currency: input.currency,
      reason: "The statement AWB does not match a shipment in this business.", actorId: input.actorId });
  } else if (state === "DISPUTED") {
    await exception(db, { tenantId: input.tenantId, providerId: input.providerId, shipmentId: shipment.id, settlementId: settlement?.id,
      remittanceId: remittance.id, importId: input.importId, kind: "AMOUNT_MISMATCH", awb: input.awb.trim(),
      expectedAmount: shipment.order.codAmount?.toString(), reportedAmount: formatMinor(gross), currency: input.currency,
      reason: shipment.currency !== input.currency ? "The remittance currency does not match the shipment currency." : "The shipment is not a COD shipment.", actorId: input.actorId });
  }
  if (duplicateReference) {
    await exception(db, { tenantId: input.tenantId, providerId: input.providerId, shipmentId: shipment?.id, settlementId: settlement?.id,
      remittanceId: remittance.id, importId: input.importId, kind: "DUPLICATE_ENTRY", awb: input.awb.trim(),
      reportedAmount: formatMinor(gross), currency: input.currency,
      reason: "The provider reference was already present in another remittance record.", actorId: input.actorId });
    state = "DISPUTED";
    await db.courierRemittance.update({ where: { id: remittance.id }, data: { state } });
  }
  if (settlement) {
    const current = await db.codSettlement.findUnique({ where: settlementKey(input.tenantId, settlement.id), select: { expectedAmount: true } });
    const active = await db.courierRemittance.findMany({ where: { tenantId: input.tenantId, settlementId: settlement.id, state: "MATCHED" }, select: { grossAmount: true } });
    const reported = active.reduce((sum, row) => sum + parseMoney(row.grossAmount), 0n);
    if (current && reported > parseMoney(current.expectedAmount) && !await db.financialException.findFirst({ where: { tenantId: input.tenantId, remittanceId: remittance.id, kind: "AMOUNT_MISMATCH", state: "OPEN" }, select: { id: true } })) {
      await exception(db, { tenantId: input.tenantId, providerId: input.providerId, shipmentId: shipment?.id, settlementId: settlement.id, remittanceId: remittance.id,
        importId: input.importId, kind: "AMOUNT_MISMATCH", awb: input.awb.trim(), expectedAmount: current.expectedAmount.toString(), reportedAmount: formatMinor(reported), currency: input.currency,
        reason: "The cumulative provider-reported remittance exceeds the expected COD amount.", actorId: input.actorId });
    }
    await reconcileSettlement(db, settlement.id, input.tenantId, input.actorId);
    await schedule(db, "FINANCIAL_RECONCILIATION", settlement.id, `financial-reconcile:${settlement.id}`);
  }
  await auditTenant(db, { userId: input.actorId, requestId: input.requestId } as TenantActor, input.tenantId,
    "FINANCIAL_REMITTANCE_RECORDED", { remittanceId: remittance.id, source: input.source, state });
  if (state !== "MATCHED" || duplicateReference) await emitNotification(db, { eventKey: `financial-remittance:${remittance.id}`, tenantId: input.tenantId,
    category: "FINANCIAL", kind: "FINANCIAL_REMITTANCE_REVIEW", title: "COD remittance requires review",
    body: "A courier remittance could not be matched cleanly and needs financial review.", link: "/app/financial", email: { templateKey: "general", values: {} }, correlationId: input.requestId });
  return state === remittance.state ? remittance : db.courierRemittance.findUniqueOrThrow({ where: { id: remittance.id } });
}

async function postLedger(db: FinancialTx, input: {
  tenantId: string; settlementId: string; remittanceId: string; kind: "COD_RECEIVED" | "COURIER_DEDUCTION"; amount: string;
  currency: string; idempotencyKey: string; direction: FinancialEntryDirection; actorId?: string; reason: string;
}) {
  if (parseMoney(input.amount) <= 0n) return;
  try {
    await db.financialLedgerEntry.create({ data: {
      tenantId: input.tenantId, settlementId: input.settlementId, remittanceId: input.remittanceId, kind: input.kind,
      direction: input.direction, amount: input.amount, currency: input.currency, idempotencyKey: input.idempotencyKey,
      reason: input.reason, actorId: input.actorId,
    } });
  } catch (error) {
    if (!isPrismaConflict(error)) throw error;
  }
}

export async function reconcileSettlement(db: FinancialTx, settlementId: string, tenantId: string, actorId?: string) {
  const settlement = await db.codSettlement.findUnique({ where: settlementKey(tenantId, settlementId), include: {
    remittances: { orderBy: { reportedAt: "asc" } }, exceptions: { where: { state: "OPEN" }, select: { id: true } },
  } });
  if (!settlement) throw new ApiError(404, "FINANCIAL_SETTLEMENT_NOT_FOUND", "The COD settlement was not found.");
  const active = settlement.remittances.filter((row) => row.state !== "REVERSED");
  const matched = active.filter((row) => row.state === "MATCHED");
  const reported = matched.reduce((sum, row) => sum + parseMoney(row.grossAmount), 0n);
  const deductions = matched.reduce((sum, row) => sum + parseMoney(row.deductionAmount), 0n);
  const received = matched.filter((row) => row.verification === "VERIFIED").reduce((sum, row) =>
    sum + parseMoney(row.grossAmount) - parseMoney(row.deductionAmount), 0n);
  const expected = parseMoney(settlement.expectedAmount);
  const discrepancy = expected - received;
  const reversed = active.length > 0 && matched.length === 0 && settlement.remittances.every((row) => row.state === "REVERSED");
  const status = settlement.exceptions.length ? "DISPUTED" : reversed ? "REVERSED" : received === 0n ? "PENDING" :
    received < expected ? "PARTIAL" : "SETTLED";
  for (const row of matched.filter((entry) => entry.verification === "VERIFIED")) {
    const net = formatMinor(parseMoney(row.grossAmount) - parseMoney(row.deductionAmount));
    await postLedger(db, { tenantId, settlementId, remittanceId: row.id, kind: "COD_RECEIVED", amount: net, currency: row.currency,
      idempotencyKey: `cod-received:${row.id}`, direction: "CREDIT", actorId, reason: "Verified courier remittance evidence." });
    await postLedger(db, { tenantId, settlementId, remittanceId: row.id, kind: "COURIER_DEDUCTION", amount: row.deductionAmount.toString(), currency: row.currency,
      idempotencyKey: `courier-deduction:${row.id}`, direction: "DEBIT", actorId, reason: "Courier deduction recorded in verified remittance evidence." });
  }
  return db.codSettlement.update({ where: settlementKey(tenantId, settlementId), data: {
    reportedAmount: formatMinor(reported), receivedAmount: formatMinor(received), deductionAmount: formatMinor(deductions),
    discrepancyAmount: formatMinor(discrepancy), status, lastReconciledAt: new Date(), settledAt: status === "SETTLED" ? new Date() : null,
  } });
}

export async function verifyRemittance(db: FinancialTx, tenantId: string, id: string, actor: TenantActor, verified: boolean, reason: string) {
  const row = await db.courierRemittance.findFirst({ where: { id, tenantId }, select: { id: true, state: true, settlementId: true } });
  if (!row) throw new ApiError(404, "FINANCIAL_REMITTANCE_NOT_FOUND", "The remittance was not found.");
  if (row.state !== "MATCHED" || !row.settlementId) throw new ApiError(409, "FINANCIAL_REMITTANCE_UNMATCHED", "Match the remittance to a COD shipment before verification.");
  const verification: RemittanceVerification = verified ? "VERIFIED" : "REJECTED";
  await db.courierRemittance.update({ where: { id }, data: { verification, verifiedAt: verified ? new Date() : null, verifiedById: verified ? actor.userId : null } });
  const settlement = await reconcileSettlement(db, row.settlementId, tenantId, actor.userId);
  await auditTenant(db, actor, tenantId, verified ? "FINANCIAL_REMITTANCE_VERIFIED" : "FINANCIAL_REMITTANCE_REJECTED",
    { remittanceId: id, settlementId: row.settlementId, reason });
  return settlement;
}

export async function postAdjustment(db: FinancialTx, input: {
  tenantId: string; settlementId?: string; actor: TenantActor; amount: string; direction: FinancialEntryDirection; reason: string; idempotencyKey: string;
}) {
  const amount = parseMoney(input.amount);
  if (amount <= 0n) throw new ApiError(422, "INVALID_ADJUSTMENT_AMOUNT", "An adjustment must be greater than zero.");
  if (input.settlementId) {
    const settlement = await db.codSettlement.findUnique({ where: settlementKey(input.tenantId, input.settlementId), select: { id: true, currency: true } });
    if (!settlement) throw new ApiError(404, "FINANCIAL_SETTLEMENT_NOT_FOUND", "The COD settlement was not found.");
    try {
      const entry = await db.financialLedgerEntry.create({ data: {
        tenantId: input.tenantId, settlementId: settlement.id, kind: "ADJUSTMENT", direction: input.direction,
        amount: formatMinor(amount), currency: settlement.currency, idempotencyKey: input.idempotencyKey, reason: input.reason, actorId: input.actor.userId,
      } });
      await auditTenant(db, input.actor, input.tenantId, "FINANCIAL_ADJUSTMENT_POSTED", { entryId: entry.id, settlementId: settlement.id, amount: formatMinor(amount), direction: input.direction, reason: input.reason });
      return entry;
    } catch (error) {
      if (!isPrismaConflict(error)) throw error;
      return db.financialLedgerEntry.findUniqueOrThrow({ where: { tenantId_idempotencyKey: { tenantId: input.tenantId, idempotencyKey: input.idempotencyKey } } });
    }
  }
  try {
    const entry = await db.financialLedgerEntry.create({ data: {
      tenantId: input.tenantId, kind: "ADJUSTMENT", direction: input.direction, amount: formatMinor(amount), currency: "INR",
      idempotencyKey: input.idempotencyKey, reason: input.reason, actorId: input.actor.userId,
    } });
    await auditTenant(db, input.actor, input.tenantId, "FINANCIAL_ADJUSTMENT_POSTED", { entryId: entry.id, amount: formatMinor(amount), direction: input.direction, reason: input.reason });
    return entry;
  } catch (error) {
    if (!isPrismaConflict(error)) throw error;
    return db.financialLedgerEntry.findUniqueOrThrow({ where: { tenantId_idempotencyKey: { tenantId: input.tenantId, idempotencyKey: input.idempotencyKey } } });
  }
}

export async function resolveException(db: FinancialTx, tenantId: string, id: string, actor: TenantActor, state: "RESOLVED" | "REJECTED", resolution: string) {
  const row = await db.financialException.findFirst({ where: { id, tenantId }, select: { id: true, state: true } });
  if (!row) throw new ApiError(404, "FINANCIAL_EXCEPTION_NOT_FOUND", "The financial exception was not found.");
  if (row.state !== "OPEN") throw new ApiError(409, "FINANCIAL_EXCEPTION_CLOSED", "This financial exception has already been resolved.");
  const updated = await db.financialException.update({ where: { id }, data: { state, resolution, resolvedAt: new Date(), resolvedById: actor.userId } });
  await auditTenant(db, actor, tenantId, "FINANCIAL_EXCEPTION_RESOLVED", { exceptionId: id, state, resolution });
  return updated;
}

export async function reverseRemittance(db: FinancialTx, tenantId: string, id: string, actor: TenantActor, reason: string) {
  const row = await db.courierRemittance.findFirst({ where: { tenantId, id }, include: { entries: true } });
  if (!row) throw new ApiError(404, "FINANCIAL_REMITTANCE_NOT_FOUND", "The remittance was not found.");
  if (row.state === "REVERSED") throw new ApiError(409, "FINANCIAL_REMITTANCE_REVERSED", "This remittance has already been reversed.");
  await db.courierRemittance.update({ where: { id }, data: { state: "REVERSED", verification: "REJECTED", verifiedAt: null, verifiedById: null } });
  for (const entry of row.entries.filter((item) => item.state === "POSTED" && item.kind !== "REVERSAL")) {
    try {
      await db.financialLedgerEntry.create({ data: { tenantId, settlementId: entry.settlementId, remittanceId: id, kind: "REVERSAL",
        direction: entry.direction === "CREDIT" ? "DEBIT" : "CREDIT", amount: entry.amount, currency: entry.currency,
        idempotencyKey: `reversal:${entry.id}`, reversalOfId: entry.id, reason, actorId: actor.userId } });
    } catch (error) {
      if (!isPrismaConflict(error)) throw error;
    }
  }
  if (row.settlementId) await reconcileSettlement(db, row.settlementId, tenantId, actor.userId);
  await auditTenant(db, actor, tenantId, "FINANCIAL_REMITTANCE_REVERSED", { remittanceId: id, reason });
  return row.settlementId;
}

export async function cancelSettlement(db: FinancialTx, tenantId: string, shipmentId: string, actorId?: string, requestId: string = randomUUID()) {
  const row = await db.codSettlement.findUnique({ where: { tenantId_shipmentId: { tenantId, shipmentId } }, include: { entries: true, remittances: true } });
  if (!row || row.remittances.some((remittance) => remittance.state !== "REVERSED")) return;
  await db.codSettlement.update({ where: settlementKey(tenantId, row.id), data: { status: "NOT_APPLICABLE", discrepancyAmount: "0.00", lastReconciledAt: new Date() } });
  const expected = row.entries.find((entry) => entry.kind === "COD_EXPECTED" && entry.state === "POSTED");
  if (expected) {
    try {
      await db.financialLedgerEntry.create({ data: { tenantId, settlementId: row.id, kind: "REVERSAL", direction: "CREDIT", amount: expected.amount,
        currency: expected.currency, idempotencyKey: `cancel-reversal:${row.id}`, reversalOfId: expected.id, reason: "COD expectation reversed because the shipment was cancelled before remittance.", actorId: actorId } });
    } catch (error) {
      if (!isPrismaConflict(error)) throw error;
    }
  }
  await db.tenantAuditEvent.create({ data: { tenantId, actorId, requestId, action: "FINANCIAL_COD_CANCELLED", detail: { settlementId: row.id, shipmentId } } });
}

export function ledgerAmount(entry: Pick<FinancialLedgerEntry, "amount" | "direction" | "state">) {
  if (entry.state === "REVERSED") return 0n;
  const amount = parseMoney(entry.amount);
  return entry.direction === "CREDIT" ? amount : -amount;
}

export function remittanceStateLabel(row: Pick<CourierRemittance, "state" | "verification">) {
  return row.verification === "VERIFIED" ? "VERIFIED" : row.state;
}

export const reconciliationRequestId = () => randomUUID();

export async function runFinancialReconciliationJob(db: PrismaClient, work: BillingJob) {
  try {
    const row = await db.codSettlement.findUnique({ where: { id: work.subjectId }, select: { tenantId: true, id: true } });
    if (!row) return { ok: true as const };
    await finishJob(db, work, row.tenantId, async (tx) => { await reconcileSettlement(tx, row.id, row.tenantId, work.id); });
    return { ok: true as const };
  } catch (error) {
    return { ok: false as const, code: await failJob(db, work, error) };
  }
}
