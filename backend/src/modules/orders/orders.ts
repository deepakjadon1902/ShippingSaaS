import { createHash } from "node:crypto";
import type { Order, Prisma } from "../../generated/prisma/client.js";
import type { OrderSource, OrderState } from "../../generated/prisma/enums.js";
import type { z } from "zod";
import { ApiError } from "../../middleware/errors.js";
import { missing } from "../tenancy/permissions.js";
import { businessTimeZone, dateWindow } from "../dashboard/period.js";
import { lifecycleSelect, openBooking, shipmentWorkflow } from "../shipments/lifecycle.js";
import { pageOf, type PageQuery, type TenantActor } from "../tenancy/scope.js";
import { decimal, merchantKey, minor, orderInput, type filters, type OrderInput, type transitionInput } from "./validation.js";

export const duplicateOrder = () => new ApiError(409, "MERCHANT_ORDER_EXISTS", "This merchant order number already exists for the business.");
export const staleOrder = () => new ApiError(409, "STALE_ORDER", "This order was updated. Reload it before making changes.");
export const orderKey = (tenantId: string, id: string) => ({ tenantId_id: { tenantId, id } });
type Actor = Pick<TenantActor, "userId" | "requestId">;
const audit = (db: Prisma.TransactionClient, actor: Actor, tenantId: string, action: string, detail: Prisma.InputJsonObject) =>
  db.tenantAuditEvent.create({ data: { tenantId, actorId: actor.userId, requestId: actor.requestId, action, detail } });

async function history(db: Prisma.TransactionClient, actor: Actor, row: Order, action: string, from: OrderState | null) {
  await db.orderEvent.create({ data: { tenantId: row.tenantId, orderId: row.id, actorId: actor.userId, action,
    from, to: row.state, revision: row.revision } });
  await audit(db, actor, row.tenantId, action, { orderId: row.id, revision: row.revision, from, to: row.state });
}

function amounts(input: OrderInput) {
  const { items, ...rest } = input;
  const lines = items.map((item, index) => ({ ...item, line: index + 1, total: decimal(minor(item.unitPrice) * BigInt(item.quantity)) }));
  const subtotal = lines.reduce((sum, item) => sum + minor(item.total), 0n);
  const total = subtotal + minor(input.shipping) + minor(input.tax ?? "0") - minor(input.discount);
  return { lines, fields: { ...rest, merchantKey: merchantKey(input.merchantNumber), subtotal: decimal(subtotal), total: decimal(total) } };
}

async function ensureUnique(db: Prisma.TransactionClient, tenantId: string, merchant: string, currentId?: string) {
  const previous = await db.order.findUnique({ where: { tenantId_merchantKey: { tenantId, merchantKey: merchant } }, select: { id: true } });
  if (previous && previous.id !== currentId) throw duplicateOrder();
}

export async function createOrder(db: Prisma.TransactionClient, actor: Actor, tenantId: string, input: OrderInput,
  source: OrderSource = "MANUAL", verb = "ORDER_CREATED") {
  const { fields, lines } = amounts(input);
  await ensureUnique(db, tenantId, fields.merchantKey);
  const row = await db.order.create({ data: { ...fields, tenantId, source } });
  await db.orderItem.createMany({ data: lines.map((line) => ({ ...line, tenantId, orderId: row.id })) });
  await history(db, actor, row, verb, null);
  return row.id;
}

export async function orderById(db: Prisma.TransactionClient, tenantId: string, id: string) {
  const row = await db.order.findUnique({ where: orderKey(tenantId, id), include: { items: { orderBy: { line: "asc" }, take: 50 } } });
  if (!row) throw missing();
  return row;
}

export async function orderDetails(db: Prisma.TransactionClient, tenantId: string, id: string) {
  const row = await orderById(db, tenantId, id);
  const shipments = await db.shipment.findMany({ where: { tenantId, orderId: id }, take: 5,
    orderBy: [{ bookedAt: "desc" }, { id: "desc" }], select: { ...lifecycleSelect, id: true, awb: true, activeOrderId: true,
      provider: { select: { name: true } } } });
  const booking = await db.courierOperation.findFirst({ where: { tenantId, orderId: id, kind: "BOOKING" },
    orderBy: [{ activeKey: "desc" }, { createdAt: "desc" }, { id: "desc" }],
    select: { id: true, state: true, activeKey: true, code: true } });
  return { ...row, fulfillment: {
    shipments: shipments.map((shipment) => ({ id: shipment.id, awb: shipment.awb, provider: shipment.provider.name,
      active: shipment.activeOrderId === id, status: shipmentWorkflow(shipment).status })),
    booking: booking && { id: booking.id, state: booking.state, active: booking.activeKey !== null, code: booking.code },
    canReopen: (row.state === "CONFIRMED" || row.state === "READY_TO_SHIP") && !shipments.length && !booking?.activeKey,
  } };
}

async function currentOrder(db: Prisma.TransactionClient, tenantId: string, id: string, revision: number) {
  const row = await db.order.findUnique({ where: orderKey(tenantId, id) });
  if (!row) throw missing();
  if (row.revision !== revision) throw staleOrder();
  return row;
}

export async function updateDraft(db: Prisma.TransactionClient, actor: Actor, tenantId: string, id: string, revision: number, input: OrderInput) {
  const row = await currentOrder(db, tenantId, id, revision);
  if (row.state !== "DRAFT") throw new ApiError(409, "ORDER_NOT_DRAFT", "Only drafts can be edited.");
  const { fields, lines } = amounts(input);
  await ensureUnique(db, tenantId, fields.merchantKey, id);
  const changed = await db.order.update({ where: orderKey(tenantId, id), data: { ...fields, revision: { increment: 1 } } });
  await db.orderItem.deleteMany({ where: { tenantId, orderId: id } });
  await db.orderItem.createMany({ data: lines.map((line) => ({ ...line, tenantId, orderId: id })) });
  await history(db, actor, changed, "ORDER_DRAFT_EDITED", row.state);
  return changed.id;
}

export async function duplicateDraft(db: Prisma.TransactionClient, actor: Actor, tenantId: string, id: string, merchantNumber: string) {
  const row = await orderById(db, tenantId, id);
  const { customerName, customerEmail, customerPhone, recipientName, recipientPhone, address1, address2, landmark,
    city, region, postalCode, country, addressNotes, paymentMode, packageCount, handlingNotes } = row;
  const format = (amount: { toString(): string } | null) => amount?.toString() ?? null;
  const copy = orderInput.parse({ merchantNumber, customerName, customerEmail, customerPhone, recipientName, recipientPhone,
    address1, address2, landmark, city, region, postalCode, country, addressNotes, paymentMode, packageCount, handlingNotes,
    shipping: row.shipping.toString(), discount: row.discount.toString(), tax: format(row.tax), codAmount: format(row.codAmount),
    weightKg: format(row.weightKg), lengthCm: format(row.lengthCm), widthCm: format(row.widthCm), heightCm: format(row.heightCm),
    items: row.items.map(({ productName, sku, quantity, unitPrice, hsn, metadata }) => ({ productName, sku, quantity, unitPrice: unitPrice.toString(), hsn, metadata })),
  });
  return createOrder(db, actor, tenantId, copy, "MANUAL", "ORDER_DUPLICATED");
}

const transitions: Record<OrderState, readonly OrderState[]> = {
  DRAFT: ["CONFIRMED", "CANCELLED"], CONFIRMED: ["READY_TO_SHIP", "CANCELLED"], READY_TO_SHIP: ["CANCELLED"], CANCELLED: [],
};

export async function changeOrder(db: Prisma.TransactionClient, actor: Actor, tenantId: string, id: string, revision: number,
  change: z.infer<typeof transitionInput>) {
  const row = await currentOrder(db, tenantId, id, revision);
  if (!transitions[row.state].includes(change.to)) throw new ApiError(409, "ORDER_TRANSITION_INVALID", "This order cannot move to the selected state.");
  if ((change.to === "CANCELLED" || change.to === "READY_TO_SHIP") &&
    (await db.shipment.findUnique({ where: { tenantId_activeOrderId: { tenantId, activeOrderId: id } }, select: { id: true } }) ||
    await db.courierOperation.findUnique({ where: { tenantId_activeKey: { tenantId, activeKey: `order:${id}` } }, select: { id: true } }))) {
    throw new ApiError(409, "ORDER_SHIPMENT_EXISTS", "Resolve the shipment or courier booking before changing this order.");
  }
  if (change.to === "READY_TO_SHIP" && (!row.weightKg || !row.lengthCm || !row.widthCm || !row.heightCm)) {
    throw new ApiError(409, "ORDER_PACKAGE_INCOMPLETE", "Weight and all package dimensions are required to mark the order ready.");
  }
  const changed = await db.order.update({ where: orderKey(tenantId, id), data: { state: change.to, revision: { increment: 1 },
    ...(change.to === "CANCELLED" ? { cancellationReason: change.reason } : {}) } });
  await history(db, actor, changed, change.to === "CANCELLED" ? "ORDER_CANCELLED" : "ORDER_STATE_CHANGED", row.state);
  return changed.id;
}

export async function reopenOrder(db: Prisma.TransactionClient, actor: Actor, tenantId: string, id: string, revision: number) {
  const row = await currentOrder(db, tenantId, id, revision);
  if (row.state !== "CONFIRMED" && row.state !== "READY_TO_SHIP") {
    throw new ApiError(409, "ORDER_TRANSITION_INVALID", "Only a confirmed or ready order can be reopened.");
  }
  if (await db.shipment.findFirst({ where: { tenantId, orderId: id }, select: { id: true } }) ||
    await db.courierOperation.findUnique({ where: { tenantId_activeKey: { tenantId, activeKey: `order:${id}` } }, select: { id: true } })) {
    throw new ApiError(409, "ORDER_SHIPMENT_EXISTS", "This order has a shipment history or an unresolved booking and cannot be reopened.");
  }
  const updated = await db.order.update({ where: orderKey(tenantId, id), data: { state: "DRAFT", revision: { increment: 1 } } });
  await history(db, actor, updated, "ORDER_REOPENED", row.state);
  return updated.id;
}

export async function once(db: Prisma.TransactionClient, actor: Actor, tenantId: string, key: string, instruction: unknown,
  work: () => Promise<string | null>) {
  const digest = createHash("sha256").update(JSON.stringify([actor.userId, instruction])).digest("hex");
  const previous = await db.orderCommand.findUnique({ where: { tenantId_key: { tenantId, key } } });
  if (previous) {
    if (previous.digest !== digest) throw new ApiError(409, "IDEMPOTENCY_CONFLICT", "This request key was used for a different action.");
    return previous.orderId;
  }
  const orderId = await work();
  await db.orderCommand.create({ data: { tenantId, key, digest, orderId } });
  return orderId;
}

const summary = { id: true, merchantNumber: true, customerName: true, customerPhone: true, state: true, paymentMode: true,
  currency: true, total: true, codAmount: true, createdAt: true, source: true, revision: true } satisfies Prisma.OrderSelect;
export type OrderFilters = z.infer<typeof filters>;
function filtered(tenantId: string, input: OrderFilters): Prisma.OrderWhereInput {
  const phrase = input.q?.replace(/[\\%_]/g, "\\$&");
  const phone = phrase && /^\+?[0-9(). -]+$/.test(phrase) ? phrase.replace(/[(). -]/g, "") : undefined;
  return { tenantId, state: input.state, paymentMode: input.paymentMode,
    ...(input.from || input.to ? { createdAt: dateWindow(input.from, input.to, input.zone === businessTimeZone) } : {}),
    ...(input.awaitingShipment && { AND: { state: { in: ["CONFIRMED", "READY_TO_SHIP"] },
      shipments: { none: { activeOrderId: { not: null } } }, courierOperations: { none: openBooking } } }),
    ...(phrase ? { OR: [{ merchantKey: { contains: merchantKey(phrase) } }, { customerName: { contains: phrase } },
      ...(phone && /\d/.test(phone) ? [{ customerPhone: { contains: phone } }, { recipientPhone: { contains: phone } }] : [])] } : {}),
  };
}

export async function orderList(db: Prisma.TransactionClient, tenantId: string, input: OrderFilters & PageQuery) {
  const point = input.cursor ? await db.order.findUnique({ where: orderKey(tenantId, input.cursor), select: { id: true, createdAt: true } }) : null;
  if (input.cursor && !point) throw new ApiError(422, "INVALID_CURSOR", "The order cursor is unavailable.");
  const rows = await db.order.findMany({ where: { AND: [filtered(tenantId, input), ...(point ? [{ OR: [
    { createdAt: { lt: point.createdAt } }, { createdAt: point.createdAt, id: { lt: point.id } },
  ] }] : [])] }, select: summary, take: input.limit + 1, orderBy: [{ createdAt: "desc" }, { id: "desc" }] });
  return pageOf(rows, input.limit, (row) => row.id);
}

export async function orderExportRows(db: Prisma.TransactionClient, tenantId: string, input: OrderFilters) {
  const rows = await db.order.findMany({ where: filtered(tenantId, input), select: summary,
    take: 501, orderBy: [{ createdAt: "desc" }, { id: "desc" }] });
  if (rows.length > 500) throw new ApiError(422, "ORDER_EXPORT_LIMIT", "Narrow the filters to export at most 500 orders.");
  return rows;
}
