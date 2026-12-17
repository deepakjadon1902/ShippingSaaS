import { randomUUID } from "node:crypto";
import { Prisma, type PrismaClient } from "../../generated/prisma/client.js";
import type { SupportCasePriority, SupportCaseSeverity, SupportCaseStatus, SupportMessageVisibility } from "../../generated/prisma/enums.js";
import { ApiError } from "../../middleware/errors.js";
import { emitNotification } from "../notifications/service.js";
import { platformPermissions } from "../tenancy/permissions.js";
import { pageOf, type TenantActor } from "../tenancy/scope.js";

export type SupportDb = PrismaClient | Prisma.TransactionClient;
const caseTimelineLimit = 250;
export type SupportInput = {
  subject: string; description: string; category: string; subcategory?: string | null;
  priority: SupportCasePriority; severity: SupportCaseSeverity; idempotencyKey?: string;
  relatedOrderId?: string; relatedShipmentId?: string; relatedAwb?: string;
  relatedPaymentId?: string; relatedInvoiceId?: string; relatedSettlementId?: string;
};
export type SupportFilters = {
  cursor?: string; limit: number; status?: SupportCaseStatus; priority?: SupportCasePriority;
  q?: string; tenantId?: string; assignedToId?: string;
};

const summarySelect = {
  id: true, tenantId: true, reference: true, subject: true, description: true, category: true, subcategory: true,
  priority: true, severity: true, status: true, createdById: true, assignedToId: true,
  relatedOrderId: true, relatedShipmentId: true, relatedAwb: true, relatedPaymentId: true,
  relatedInvoiceId: true, relatedSettlementId: true, resolutionSummary: true, closureReason: true,
  reopenReason: true, revision: true, resolvedAt: true, closedAt: true, createdAt: true, updatedAt: true,
  tenant: { select: { id: true, name: true, status: true } },
  creator: { select: { id: true, name: true, email: true } },
  assignee: { select: { id: true, name: true, email: true } },
} satisfies Prisma.SupportCaseSelect;

type CaseSummary = Prisma.SupportCaseGetPayload<{ select: typeof summarySelect }>;

const transitionMap: Record<SupportCaseStatus, readonly SupportCaseStatus[]> = {
  OPEN: ["TRIAGED", "IN_PROGRESS"],
  TRIAGED: ["IN_PROGRESS", "WAITING_FOR_MERCHANT", "WAITING_FOR_INTERNAL_TEAM"],
  IN_PROGRESS: ["WAITING_FOR_MERCHANT", "WAITING_FOR_INTERNAL_TEAM", "RESOLVED"],
  WAITING_FOR_MERCHANT: ["IN_PROGRESS", "RESOLVED"],
  WAITING_FOR_INTERNAL_TEAM: ["IN_PROGRESS", "RESOLVED"],
  RESOLVED: ["CLOSED", "IN_PROGRESS"],
  CLOSED: ["IN_PROGRESS"],
};

function invalidReference() {
  return new ApiError(422, "SUPPORT_REFERENCE_NOT_FOUND", "The related record does not belong to this business or does not exist.");
}

function conflict(message = "This support case changed elsewhere. Refresh it before trying again.") {
  return new ApiError(409, "SUPPORT_CASE_CONFLICT", message);
}

async function assertReferences(db: Prisma.TransactionClient, tenantId: string, input: SupportInput) {
  if (input.relatedOrderId && !await db.order.findFirst({ where: { id: input.relatedOrderId, tenantId }, select: { id: true } })) throw invalidReference();
  if (input.relatedShipmentId || input.relatedAwb) {
    const shipment = await db.shipment.findFirst({ where: { tenantId, ...(input.relatedShipmentId ? { id: input.relatedShipmentId } : {}), ...(input.relatedAwb ? { awb: input.relatedAwb } : {}) }, select: { id: true } });
    if (!shipment) throw invalidReference();
  }
  if (input.relatedSettlementId && !await db.codSettlement.findFirst({ where: { id: input.relatedSettlementId, tenantId }, select: { id: true } })) throw invalidReference();
  if (input.relatedPaymentId && !await db.billingPayment.findFirst({ where: { id: input.relatedPaymentId, checkout: { subscription: { tenantId } } }, select: { id: true } })) throw invalidReference();
  if (input.relatedInvoiceId && !await db.billingInvoice.findFirst({ where: { id: input.relatedInvoiceId, checkout: { subscription: { tenantId } } }, select: { id: true } })) throw invalidReference();
}

async function platformRecipients(db: Prisma.TransactionClient) {
  const grants = await db.platformRoleGrant.findMany({ where: { role: { in: ["SUPER_ADMIN", "SUPPORT_ADMIN"] } },
    select: { userId: true }, orderBy: { userId: "asc" }, take: 1000 });
  return grants.map((grant) => grant.userId);
}

async function notifyPlatform(db: Prisma.TransactionClient, eventKey: string, title: string, body: string, caseId: string, correlationId: string) {
  const userIds = await platformRecipients(db);
  if (!userIds.length) return;
  await emitNotification(db, { eventKey, category: "SYSTEM", kind: "SUPPORT_CASE_UPDATE", title, body, link: `/admin/support/${caseId}`, userIds, correlationId });
}

async function notifyMerchant(db: Prisma.TransactionClient, row: { id: string; tenantId: string; createdById: string; reference: string; subject: string }, eventKey: string, title: string, body: string, correlationId: string) {
  await emitNotification(db, { eventKey, tenantId: row.tenantId, kind: "SUPPORT_CASE_UPDATE", category: "SYSTEM", title, body, link: `/app/support/${row.id}`, userIds: [row.createdById], correlationId });
}

async function recordEvent(db: Prisma.TransactionClient, actor: TenantActor | null, row: { id: string; tenantId: string }, action: string,
  detail: Prisma.InputJsonObject = {}, fromStatus?: SupportCaseStatus, toStatus?: SupportCaseStatus) {
  return db.supportCaseEvent.create({ data: { caseId: row.id, tenantId: row.tenantId, actorId: actor?.userId, requestId: actor?.requestId ?? randomUUID(), action, fromStatus, toStatus, detail } });
}

async function serialize(db: SupportDb, row: CaseSummary, includeInternal: boolean) {
  const [messages, events] = await Promise.all([
    db.supportCaseMessage.findMany({ where: { caseId: row.id, tenantId: row.tenantId, ...(includeInternal ? {} : { visibility: "MERCHANT" }) }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: caseTimelineLimit,
      select: { id: true, authorId: true, visibility: true, body: true, createdAt: true, author: { select: { name: true, email: true } } } }),
    db.supportCaseEvent.findMany({ where: { caseId: row.id, tenantId: row.tenantId, ...(includeInternal ? {} : { action: { not: "INTERNAL_NOTE_ADDED" } }) }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: caseTimelineLimit,
      select: { id: true, action: true, fromStatus: true, toStatus: true, detail: true, createdAt: true, actor: { select: { id: true, name: true, email: true } } } }),
  ]);
  return { ...row, messages, events: events.map((event) => ({ ...event, detail: includeInternal ? event.detail : null })) };
}

async function findSummary(db: SupportDb, tenantId: string, caseId: string) {
  const row = await db.supportCase.findFirst({ where: { id: caseId, tenantId }, select: summarySelect });
  if (!row) throw new ApiError(404, "SUPPORT_CASE_NOT_FOUND", "The support case was not found.");
  return row;
}

export async function getSummary(db: SupportDb, tenantId: string, caseId: string) {
  return findSummary(db, tenantId, caseId);
}

export async function createCase(db: Prisma.TransactionClient, actor: TenantActor, tenantId: string, input: SupportInput) {
  if (input.idempotencyKey) {
    const existing = await db.supportCase.findUnique({ where: { idempotencyKey: input.idempotencyKey }, select: summarySelect });
    if (existing) {
      if (existing.tenantId !== tenantId) throw conflict("This idempotency key is already associated with another business.");
      return serialize(db, existing, false);
    }
  }
  await assertReferences(db, tenantId, input);
  let row: CaseSummary;
  try {
    row = await db.supportCase.create({ data: {
      tenantId, idempotencyKey: input.idempotencyKey, reference: `SUP-${Date.now().toString(36).toUpperCase()}-${randomUUID().slice(0, 8).toUpperCase()}`,
      subject: input.subject, description: input.description, category: input.category, subcategory: input.subcategory,
      priority: input.priority, severity: input.severity, createdById: actor.userId,
      relatedOrderId: input.relatedOrderId, relatedShipmentId: input.relatedShipmentId, relatedAwb: input.relatedAwb,
      relatedPaymentId: input.relatedPaymentId, relatedInvoiceId: input.relatedInvoiceId, relatedSettlementId: input.relatedSettlementId,
    }, select: summarySelect });
  } catch (error) {
    if (!input.idempotencyKey || !(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") throw error;
    const existing = await db.supportCase.findUnique({ where: { idempotencyKey: input.idempotencyKey }, select: summarySelect });
    if (!existing) throw error;
    if (existing.tenantId !== tenantId) throw conflict("This idempotency key is already associated with another business.");
    return serialize(db, existing, false);
  }
  await recordEvent(db, actor, row, "CASE_CREATED", { category: input.category, priority: input.priority, severity: input.severity }, undefined, "OPEN");
  await notifyPlatform(db, `support-case-created:${row.id}`, "New support request", `${row.reference}: ${row.subject}`, row.id, actor.requestId);
  return serialize(db, row, false);
}

function filtersFor(filters: SupportFilters): Prisma.SupportCaseWhereInput {
  const q = filters.q?.trim();
  return {
    ...(filters.cursor ? { id: { lt: filters.cursor } } : {}),
    ...(filters.tenantId ? { tenantId: filters.tenantId } : {}),
    ...(filters.assignedToId ? { assignedToId: filters.assignedToId } : {}),
    ...(filters.status ? { status: filters.status } : {}), ...(filters.priority ? { priority: filters.priority } : {}),
    ...(q ? { OR: [{ reference: { contains: q } }, { subject: { contains: q } }, { relatedAwb: { contains: q } }, { relatedOrderId: { contains: q } }, { relatedShipmentId: { contains: q } }] } : {}),
  };
}

export async function listCases(db: SupportDb, filters: SupportFilters, includeInternal: boolean) {
  const rows = await db.supportCase.findMany({ where: filtersFor(filters), select: summarySelect, orderBy: [{ updatedAt: "desc" }, { id: "desc" }], take: filters.limit + 1 });
  const page = pageOf(rows, filters.limit, (row) => row.id);
  if (!includeInternal) return page;
  return { ...page, items: await Promise.all(page.items.map((row) => serialize(db, row, true))) };
}

export async function getCase(db: SupportDb, tenantId: string, caseId: string, includeInternal: boolean) {
  return serialize(db, await findSummary(db, tenantId, caseId), includeInternal);
}

export async function getCaseById(db: SupportDb, caseId: string, includeInternal: boolean) {
  const row = await db.supportCase.findUnique({ where: { id: caseId }, select: summarySelect });
  if (!row) throw new ApiError(404, "SUPPORT_CASE_NOT_FOUND", "The support case was not found.");
  return serialize(db, row, includeInternal);
}

async function updateCase(db: Prisma.TransactionClient, actor: TenantActor, row: CaseSummary, data: Prisma.SupportCaseUpdateInput,
  action: string, detail: Prisma.InputJsonObject, fromStatus?: SupportCaseStatus, toStatus?: SupportCaseStatus) {
  const result = await db.supportCase.updateMany({ where: { id: row.id, tenantId: row.tenantId, revision: row.revision }, data: { ...data, revision: { increment: 1 } } });
  if (!result.count) throw conflict();
  await recordEvent(db, actor, row, action, detail, fromStatus, toStatus);
  return findSummary(db, row.tenantId, row.id);
}

export async function addMerchantReply(db: Prisma.TransactionClient, actor: TenantActor, tenantId: string, caseId: string, body: string, expectedRevision: number) {
  const row = await findSummary(db, tenantId, caseId);
  if (row.revision !== expectedRevision) throw conflict();
  if (row.status === "CLOSED") throw new ApiError(409, "SUPPORT_CASE_CLOSED", "Reopen this case before replying.");
  const nextStatus = row.status === "WAITING_FOR_MERCHANT" ? "IN_PROGRESS" : row.status;
  const updated = await updateCase(db, actor, row, nextStatus === row.status ? {} : { status: nextStatus }, "MERCHANT_REPLIED", { message: "merchant-visible" }, row.status, nextStatus);
  await db.supportCaseMessage.create({ data: { caseId: row.id, tenantId, authorId: actor.userId, visibility: "MERCHANT", body } });
  await notifyPlatform(db, `support-merchant-reply:${row.id}:${row.revision + 1}`, "Merchant replied to support", `${row.reference}: ${row.subject}`, row.id, actor.requestId);
  return serialize(db, updated, false);
}

export async function addPlatformMessage(db: Prisma.TransactionClient, actor: TenantActor, row: CaseSummary, body: string, visibility: SupportMessageVisibility) {
  const message = await db.supportCaseMessage.create({ data: { caseId: row.id, tenantId: row.tenantId, authorId: actor.userId, visibility, body } });
  await recordEvent(db, actor, row, visibility === "INTERNAL" ? "INTERNAL_NOTE_ADDED" : "SUPPORT_REPLIED", { visibility });
  if (visibility === "MERCHANT") await notifyMerchant(db, row, `support-reply:${message.id}`, "Support replied", `${row.reference}: Support has replied to your request.`, actor.requestId);
  return serialize(db, await findSummary(db, row.tenantId, row.id), true);
}

export async function assignCase(db: Prisma.TransactionClient, actor: TenantActor, row: CaseSummary, assignedToId: string | null) {
  if (assignedToId) {
    const grant = await db.platformRoleGrant.findUnique({ where: { userId: assignedToId }, select: { role: true } });
    if (!grant || !platformPermissions[grant.role].includes("platform.support.read")) throw new ApiError(422, "SUPPORT_ASSIGNEE_INVALID", "Assign the case to an authorized support staff member.");
  }
  const updated = await updateCase(db, actor, row, { assignee: assignedToId ? { connect: { id: assignedToId } } : { disconnect: true } },
    "CASE_ASSIGNED", { assignedToId: assignedToId ?? null });
  await notifyMerchant(db, row, `support-assignment:${row.id}:${row.revision + 1}`, "Support request updated", `${row.reference}: A support staff member is now assigned.`, actor.requestId);
  return serialize(db, updated, true);
}

export async function manageCase(db: Prisma.TransactionClient, actor: TenantActor, row: CaseSummary, input: {
  status?: SupportCaseStatus; priority?: SupportCasePriority; severity?: SupportCaseSeverity; resolutionSummary?: string; closureReason?: string;
}) {
  const nextStatus = input.status ?? row.status;
  if (nextStatus !== row.status && !transitionMap[row.status].includes(nextStatus)) throw new ApiError(409, "SUPPORT_STATUS_TRANSITION_INVALID", "That support status transition is not allowed.");
  if (nextStatus === "RESOLVED" && !(input.resolutionSummary ?? row.resolutionSummary)?.trim()) throw new ApiError(422, "SUPPORT_RESOLUTION_REQUIRED", "Add a resolution summary before resolving the case.");
  if (nextStatus === "CLOSED" && !(input.closureReason ?? row.closureReason)?.trim()) throw new ApiError(422, "SUPPORT_CLOSURE_REASON_REQUIRED", "Add a closure reason before closing the case.");
  const data: Prisma.SupportCaseUpdateInput = {};
  if (input.priority) data.priority = input.priority;
  if (input.severity) data.severity = input.severity;
  if (input.resolutionSummary !== undefined) data.resolutionSummary = input.resolutionSummary;
  if (input.closureReason !== undefined) data.closureReason = input.closureReason;
  if (nextStatus !== row.status) {
    data.status = nextStatus;
    data.resolvedAt = nextStatus === "RESOLVED" ? new Date() : null;
    data.closedAt = nextStatus === "CLOSED" ? new Date() : null;
  }
  const updated = await updateCase(db, actor, row, data, nextStatus !== row.status ? "STATUS_CHANGED" : "CASE_UPDATED",
    { priority: input.priority ?? row.priority, severity: input.severity ?? row.severity }, row.status, nextStatus);
  if (nextStatus !== row.status || input.priority || input.severity) {
    await notifyMerchant(db, row, `support-case-updated:${row.id}:${row.revision + 1}`, "Support request updated", `${row.reference}: Your support request status or priority changed.`, actor.requestId);
  }
  return serialize(db, updated, true);
}

export async function reopenCase(db: Prisma.TransactionClient, actor: TenantActor, row: CaseSummary, reason: string, expectedRevision: number) {
  if (row.revision !== expectedRevision) throw conflict();
  if (!["RESOLVED", "CLOSED"].includes(row.status)) throw new ApiError(409, "SUPPORT_REOPEN_UNAVAILABLE", "Only resolved or closed cases can be reopened.");
  const updated = await updateCase(db, actor, row, { status: "IN_PROGRESS", reopenReason: reason, resolvedAt: null, closedAt: null }, "CASE_REOPENED", { reason }, row.status, "IN_PROGRESS");
  await notifyPlatform(db, `support-case-reopened:${row.id}:${row.revision + 1}`, "Support request reopened", `${row.reference}: ${row.subject}`, row.id, actor.requestId);
  return serialize(db, updated, false);
}

export async function context(db: SupportDb, row: CaseSummary) {
  const [order, shipment, payment, invoice, settlement] = await Promise.all([
    row.relatedOrderId ? db.order.findFirst({ where: { tenantId: row.tenantId, id: row.relatedOrderId }, select: { id: true, merchantNumber: true, state: true, createdAt: true, updatedAt: true } }) : null,
    row.relatedShipmentId ? db.shipment.findFirst({ where: { tenantId: row.tenantId, id: row.relatedShipmentId }, select: { id: true, awb: true, state: true, bookedAt: true, cancelledAt: true, tracking: { select: { state: true, status: true, statusAt: true, updatedAt: true } } } }) : null,
    row.relatedPaymentId ? db.billingPayment.findFirst({ where: { id: row.relatedPaymentId, checkout: { subscription: { tenantId: row.tenantId } } }, select: { id: true, state: true, invoice: { select: { number: true, state: true } } } }) : null,
    row.relatedInvoiceId ? db.billingInvoice.findFirst({ where: { id: row.relatedInvoiceId, checkout: { subscription: { tenantId: row.tenantId } } }, select: { id: true, number: true, state: true } }) : null,
    row.relatedSettlementId ? db.codSettlement.findFirst({ where: { id: row.relatedSettlementId, tenantId: row.tenantId }, select: { id: true, status: true, updatedAt: true } }) : null,
  ]);
  return { order, shipment, payment, invoice, settlement };
}

export async function contextForCaseId(db: SupportDb, caseId: string) {
  const row = await db.supportCase.findUnique({ where: { id: caseId }, select: summarySelect });
  if (!row) throw new ApiError(404, "SUPPORT_CASE_NOT_FOUND", "The support case was not found.");
  return context(db, row);
}

export async function exportCases(db: SupportDb, filters: SupportFilters) {
  const rows = await db.supportCase.findMany({ where: filtersFor(filters), select: summarySelect, orderBy: [{ updatedAt: "desc" }, { id: "desc" }], take: Math.min(filters.limit, 1000) });
  const quote = (value: unknown) => `"${String(value ?? "").replaceAll('"', '""')}"`;
  return [
    ["Reference", "Business", "Subject", "Status", "Priority", "Severity", "Category", "Assigned support", "Created", "Updated"].map(quote).join(","),
    ...rows.map((row) => [row.reference, row.tenant.name, row.subject, row.status, row.priority, row.severity, row.category, row.assignee?.email, row.createdAt.toISOString(), row.updatedAt.toISOString()].map(quote).join(",")),
  ].join("\n");
}

export function isTransitionAllowed(from: SupportCaseStatus, to: SupportCaseStatus) { return from === to || transitionMap[from].includes(to); }
