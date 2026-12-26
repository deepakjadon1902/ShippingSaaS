import { createHash } from "node:crypto";
import { Prisma, type BillingJob, type CourierOperation, type PrismaClient } from "../../generated/prisma/client.js";
import type { CourierCapabilityKind, CourierOperationKind, CourierOperationState } from "../../generated/prisma/enums.js";
import { z } from "zod";
import { ApiError } from "../../middleware/errors.js";
import { failJob, finishJob } from "../billing/jobs.js";
import { schedule } from "../billing/subscriptions.js";
import { orderById, orderKey } from "../orders/orders.js";
import { checkPermission, missing } from "../tenancy/permissions.js";
import { auditTenant, lockTenant, tenantMembership, type TenantActor } from "../tenancy/scope.js";
import { capability, type CourierRuntime, verifyCapability } from "./credentials.js";
import { lifecycleSelect, shipmentWorkflow, terminalTracking } from "./lifecycle.js";
import { availability, bookingInput, bookingResult, cancellationInput, operationResult, pickupInput, providerCode,
  ProviderFault, rate, readProviderError, snapshotSchema, type CallContext, type FailureCode, type Secrets, type Snapshot } from "./providers.js";
import { courierCall } from "./telemetry.js";
import { cancelSettlement, ensureCodSettlement } from "../financial/reconciliation.js";
import { emitNotification } from "../notifications/service.js";

export const operationKey = (tenantId: string, id: string) => ({ tenantId_id: { tenantId, id } });
export const shipmentKey = operationKey;
const jobKey = (id: string) => `courier-op:${id}`;
export const method = { BOOKING: "SHIPMENT_BOOKING", PICKUP: "PICKUP", CANCELLATION: "CANCELLATION" } as const satisfies Record<CourierOperationKind, CourierCapabilityKind>;
export const usePermission = (kind: CourierOperationKind) => kind === "BOOKING" ? "shipments.book" : kind === "PICKUP" ? "shipments.update" : "shipments.cancel";
type Access = Awaited<ReturnType<typeof capability>>;

function requireOpenOrder(state: string) {
  if (state !== "CONFIRMED" && state !== "READY_TO_SHIP") throw new ApiError(409, "ORDER_NOT_READY", "Confirm this order before preparing a shipment.");
}

export async function orderSnapshot(db: Prisma.TransactionClient, tenantId: string, orderId: string, pickupPin: string) {
  const row = await orderById(db, tenantId, orderId);
  requireOpenOrder(row.state);
  const { weightKg, lengthCm, widthCm, heightCm, postalCode, packageCount, paymentMode, codAmount, total, currency } = row;
  const parsed = snapshotSchema.safeParse({
    assumptions: { pickupPin, destinationPin: postalCode, weightKg: weightKg?.toString(), lengthCm: lengthCm?.toString(),
      widthCm: widthCm?.toString(), heightCm: heightCm?.toString(), packageCount, paymentMode, codAmount: codAmount?.toString() ?? null,
      declaredValue: total.toString(), currency },
    merchantNumber: row.merchantNumber, recipientName: row.recipientName ?? row.customerName, recipientPhone: row.recipientPhone ?? row.customerPhone,
    address1: row.address1, address2: row.address2, landmark: row.landmark, city: row.city, region: row.region, addressNotes: row.addressNotes,
    handlingNotes: row.handlingNotes, items: row.items.map((item) => ({ ...item, unitPrice: item.unitPrice.toString() })),
  });
  if (!parsed.success || row.country !== "IN") throw new ApiError(422, "PACKAGE_INVALID", "Provide dimensions, weight and a domestic delivery address on the order.");
  return { snapshot: parsed.data, revision: row.revision };
}

export function redactedResult<T>(result: T, values: Secrets): T {
  function contains(value: unknown): boolean {
    if (typeof value === "string") return Object.values(values).some((secret) => secret.length < 6 ? value === secret : value.includes(secret));
    if (typeof value === "object" && value !== null) return Object.values(value).some(contains);
    return false;
  }
  if (contains(result)) throw new ProviderFault("INVALID_RESPONSE");
  return result;
}

export function context(access: Access, requestId: string, reference: string, signal: AbortSignal): CallContext {
  return { secrets: access.secrets, environment: access.credential.environment, requestId, reference, signal, providerCode: access.provider.code };
}

export async function serviceability(runtime: CourierRuntime, access: Access, snapshot: Snapshot, requestId: string) {
  try {
    const result = await courierCall(runtime, access.adapter, "SERVICEABILITY", requestId, async (signal) =>
      redactedResult(availability.parse(await access.adapter.serviceability!(snapshot.assumptions, context(access, requestId, requestId, signal))), access.secrets),
    (value) => ({ outcome: value.available ? "SUCCESS" : "REJECTED" }));
    return { ...result, providerId: access.provider.id,
      providerName: access.provider.name, checkedAt: new Date() };
  } catch (error) { throw readProviderError(error); }
}

export async function fetchQuote(runtime: CourierRuntime, access: Access, snapshot: Snapshot, requestId: string) {
  try {
    return await courierCall(runtime, access.adapter, "RATES", requestId, async (signal) => {
      const result = await access.adapter.rate!(snapshot.assumptions, context(access, requestId, requestId, signal));
      const validated = redactedResult(rate.parse(result), access.secrets);
      const received = new Date();
      const remoteExpiry = validated.expiresAt ? new Date(validated.expiresAt).valueOf() : Infinity;
      if (!(remoteExpiry > received.valueOf())) throw new ProviderFault("INVALID_RESPONSE");
      const localExpiry = received.valueOf() + 15 * 60_000;
      return { ...validated, retrievedAt: received, usableUntil: new Date(Math.min(remoteExpiry, localExpiry)), sourceExpiry: remoteExpiry <= localExpiry };
    });
  } catch (error) { throw readProviderError(error); }
}

export const quoteView = { id: true, amount: true, currency: true, serviceCode: true, serviceName: true, estimated: true, assumptions: true,
  createdAt: true, expiresAt: true, sourceExpiry: true, provider: { select: { id: true, name: true } } } satisfies Prisma.CourierQuoteSelect;

export async function saveQuote(db: Prisma.TransactionClient, tenantId: string, orderId: string, access: Access, input: Awaited<ReturnType<typeof orderSnapshot>>,
  result: Awaited<ReturnType<typeof fetchQuote>>) {
  const quote = await db.courierQuote.create({ data: { tenantId, orderId, orderRevision: input.revision, providerId: access.provider.id,
    credentialId: access.credential.id, adapterVersion: access.adapter.version, serviceCode: result.serviceCode, serviceName: result.serviceName,
    providerQuoteRef: result.providerQuoteRef, amount: result.amount, currency: result.currency, estimated: result.estimated, assumptions: input.snapshot.assumptions,
    createdAt: result.retrievedAt, expiresAt: result.usableUntil, sourceExpiry: result.sourceExpiry }, select: quoteView });
  await schedule(db, "COURIER_QUOTE", quote.id, `courier-quote:${quote.id}`, quote.expiresAt);
  return quote;
}

export const operationView = { id: true, providerId: true, orderId: true, shipmentId: true, kind: true, state: true,
  code: true, providerRef: true, createdAt: true, updatedAt: true, credential: { select: { environment: true, assignment: { select: { provider: { select: { name: true } } } } } },
} satisfies Prisma.CourierOperationSelect;
type NewOperation = { kind: "BOOKING"; providerId: string; orderId: string; quoteId?: string; serviceCode?: string } |
  { kind: "PICKUP"; shipmentId: string; from: string; to: string } |
  { kind: "CANCELLATION"; shipmentId: string; reason: z.infer<typeof cancellationInput>["reason"] };

async function operationEvent(db: Prisma.TransactionClient, row: CourierOperation, requestId: string) {
  await db.courierOperationEvent.create({ data: { tenantId: row.tenantId, operationId: row.id, state: row.state, code: row.code, requestId } });
  await db.tenantAuditEvent.create({ data: { tenantId: row.tenantId, actorId: row.actorId, requestId,
    action: `COURIER_${row.kind}_${row.state}`, detail: { operationId: row.id, providerId: row.providerId, code: row.code } } });
}

export async function prepareOperation(db: Prisma.TransactionClient, runtime: CourierRuntime, actor: TenantActor, tenantId: string,
  idempotencyKey: string, input: NewOperation) {
  const digest = createHash("sha256").update(JSON.stringify([actor.userId, input])).digest("hex");
  const prior = await db.courierOperation.findUnique({ where: { tenantId_idempotencyKey: { tenantId, idempotencyKey } } });
  if (prior) {
    if (prior.digest !== digest) throw new ApiError(409, "IDEMPOTENCY_CONFLICT", "This request key already belongs to another operation.");
    return { id: prior.id, job: null };
  }
  let providerId: string;
  let orderId: string;
  let shipmentId: string | undefined;
  let activeKey: string;
  let quoteId: string | undefined;
  let payload: Prisma.InputJsonObject;
  let access: Access;
  if (input.kind === "BOOKING") {
    ({ providerId, orderId, quoteId } = input);
    access = await capability(db, runtime, tenantId, providerId, method.BOOKING);
    const order = await orderSnapshot(db, tenantId, orderId, access.credential.pickupPin);
    if (await db.shipment.findUnique({ where: { tenantId_activeOrderId: { tenantId, activeOrderId: orderId } } })) throw busyOrder();
    const quote = quoteId ? await db.courierQuote.findFirst({ where: { id: quoteId, tenantId, orderId, providerId } }) : null;
    if ((quoteId || access.adapter.requiresQuote) && (!quote || quote.orderRevision !== order.revision ||
      quote.credentialId !== access.credential.id || quote.adapterVersion !== access.adapter.version ||
      quote.expiresAt <= new Date())) throw new ApiError(409, "QUOTE_EXPIRED_OR_INVALID", "Refresh courier rates before booking.");
    const serviceCode = quote?.serviceCode ?? input.serviceCode;
    if (!serviceCode) throw new ApiError(422, "SERVICE_REQUIRED", "Select a courier service or quote.");
    payload = { ...bookingInput.parse({ ...order, orderRevision: order.revision, serviceCode, providerQuoteRef: quote?.providerQuoteRef ?? null }) };
    activeKey = `order:${orderId}`;
  } else {
    shipmentId = input.shipmentId;
    const shipment = await db.shipment.findUnique({ where: shipmentKey(tenantId, shipmentId), select: {
      ...lifecycleSelect, environment: true, providerId: true, orderId: true, awb: true, providerRef: true,
    } });
    if (!shipment) throw missing();
    if (shipment.state !== "BOOKED" || shipment.environment !== runtime.environment) {
      throw new ApiError(409, "SHIPMENT_STATE_INVALID", "Only an eligible booked shipment can use this operation.");
    }
    ({ providerId, orderId } = shipment);
    access = await capability(db, runtime, tenantId, providerId, method[input.kind]);
    if (!shipmentWorkflow(shipment).beforePickup) {
      throw new ApiError(409, "SHIPMENT_ALREADY_MOVING", "Pickup and cancellation requests are only available before the shipment moves.");
    }
    const booked = await db.courierOperation.findFirst({ where: { tenantId, shipmentId, kind: "BOOKING", state: "CONFIRMED" },
      select: { credentialId: true } });
    if (!booked || booked.credentialId !== access.credential.id) {
      throw new ApiError(409, "SHIPMENT_COURIER_ACCOUNT_CHANGED", "The original courier account must be reviewed before this operation.");
    }
    activeKey = `ship:${shipmentId}`;
    const providerRefs = { shipmentRef: shipment.providerRef, awb: shipment.awb };
    if (input.kind === "PICKUP") {
      if (await db.courierOperation.findFirst({ where: { tenantId, shipmentId, kind: "PICKUP", state: "CONFIRMED" } })) throw busyOrder();
      const first = Date.parse(input.from);
      const last = Date.parse(input.to);
      if (first < Date.now() || last <= first || last - first > 86_400_000 || first > Date.now() + 14 * 86_400_000) {
        throw new ApiError(422, "PICKUP_WINDOW_INVALID", "Choose a future collection window within the next 14 days.");
      }
      payload = { ...providerRefs, from: input.from, to: input.to };
    } else payload = { ...providerRefs, reason: input.reason };
  }
  if (await db.courierOperation.findUnique({ where: { tenantId_activeKey: { tenantId, activeKey } } })) throw busyOrder();
  const row = await db.courierOperation.create({ data: { tenantId, providerId, orderId, shipmentId, quoteId, activeKey,
    credentialId: access.credential.id, adapterVersion: access.adapter.version, idempotencyKey, digest, kind: input.kind,
    actorId: actor.userId, requestId: actor.requestId, input: payload } });
  await auditTenant(db, actor, tenantId, "COURIER_OPERATION_REQUESTED", { operationId: row.id, kind: row.kind, providerId });
  await db.courierOperationEvent.create({ data: { tenantId, operationId: row.id, state: row.state, requestId: actor.requestId } });
  await schedule(db, "COURIER_OPERATION", row.id, jobKey(row.id));
  const job = await db.billingJob.findUniqueOrThrow({ where: { dedupeKey: jobKey(row.id) }, select: { id: true } });
  return { id: row.id, job: job.id };
}

function busyOrder() { return new ApiError(409, "COURIER_OPERATION_EXISTS", "A shipment or courier operation already exists for this record."); }
const terminal = (state: CourierOperationState) => state === "CONFIRMED" || state === "FAILED";
const recoveryDelay = 60_000;
const jobLease = (job: BillingJob) => ({ id: job.id, state: "RUNNING" as const, claimToken: job.claimToken, leaseUntil: { gt: new Date() } });
type Normalized = z.infer<typeof bookingResult> | z.infer<typeof operationResult>;
type OperationCode = FailureCode | "SHIPMENT_PROGRESS_CHANGED" | "TRACKING_CONFLICT";
async function recordResult(tx: Prisma.TransactionClient, current: CourierOperation, state: CourierOperationState,
  code: OperationCode | null, reference?: string, shipmentId?: string) {
  const row = await tx.courierOperation.update({ where: operationKey(current.tenantId, current.id),
    data: { state, code, ...(terminal(state) && { activeKey: null, input: {} }),
      ...(reference && { providerRef: reference }), ...(shipmentId && { shipmentId }) } });
  await operationEvent(tx, row, current.requestId);
}

async function dispatchAccess(tx: Prisma.TransactionClient, runtime: CourierRuntime, row: CourierOperation, alreadySent: boolean) {
  if (!alreadySent) {
    try {
      const { permissions } = await tenantMembership(tx, row.actorId, row.tenantId);
      checkPermission(permissions, usePermission(row.kind));
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      await recordResult(tx, row, "FAILED", "ACCESS_CHANGED");
      return null;
    }
  }
  let access: Access;
  try {
    access = await capability(tx, runtime, row.tenantId, row.providerId, method[row.kind]);
    if (!alreadySent && row.kind === "BOOKING" && access.adapter.requiresServiceability) {
      await capability(tx, runtime, row.tenantId, row.providerId, "SERVICEABILITY");
    }
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    await recordResult(tx, row, alreadySent ? "UNCERTAIN" : "FAILED", error.code === "COURIER_CREDENTIAL_UNAVAILABLE" ? "CREDENTIAL_UNAVAILABLE" : "PROVIDER_UNAVAILABLE");
    return null;
  }
  if (access.credential.id !== row.credentialId || access.adapter.version !== row.adapterVersion) {
    await recordResult(tx, row, alreadySent ? "UNCERTAIN" : "FAILED", "CREDENTIAL_UNAVAILABLE");
    return null;
  }
  if (alreadySent) return access;
  if (row.kind === "BOOKING") {
    const order = await tx.order.findUniqueOrThrow({ where: orderKey(row.tenantId, row.orderId), select: { state: true, revision: true } });
    const payload = bookingInput.parse(row.input);
    if (order.state === "CANCELLED" || order.revision !== payload.orderRevision) {
      await recordResult(tx, row, "FAILED", "ORDER_CHANGED");
      return null;
    }
    if (row.quoteId && !await tx.courierQuote.findFirst({ where: { id: row.quoteId, tenantId: row.tenantId, expiresAt: { gt: new Date() } } })) {
      await recordResult(tx, row, "FAILED", "QUOTE_EXPIRED");
      return null;
    }
  } else {
    const shipment = row.shipmentId && await tx.shipment.findUnique({ where: shipmentKey(row.tenantId, row.shipmentId), select: lifecycleSelect });
    if (!shipment || !shipmentWorkflow(shipment).beforePickup) {
      await recordResult(tx, row, "FAILED", "SHIPMENT_PROGRESS_CHANGED");
      return null;
    }
    if (row.kind === "PICKUP" && Date.parse(pickupInput.parse(row.input).from) <= Date.now()) {
      await recordResult(tx, row, "FAILED", "ORDER_CHANGED");
      return null;
    }
  }
  return access;
}

async function begin(db: PrismaClient, runtime: CourierRuntime, job: BillingJob, row: CourierOperation) {
  return db.$transaction(async (tx) => {
    await lockTenant(tx, row.tenantId);
    await tx.$queryRaw`SELECT id FROM billing_jobs WHERE id = ${job.id} FOR UPDATE`;
    if (!await tx.billingJob.findFirst({ where: jobLease(job), select: { id: true } })) return;
    const current = await tx.courierOperation.findUniqueOrThrow({ where: operationKey(row.tenantId, row.id) });
    if (terminal(current.state)) return;
    const alreadySent = current.state !== "QUEUED";
    const access = await dispatchAccess(tx, runtime, current, alreadySent);
    if (!access) return;
    if (current.state === "DISPATCHING") await recordResult(tx, current, "UNCERTAIN", "OPERATOR_REVIEW");
    if (!alreadySent) {
      const next = await tx.courierOperation.update({ where: operationKey(current.tenantId, current.id),
        data: { state: "DISPATCHING", dispatchedAt: new Date() } });
      await operationEvent(tx, next, current.requestId);
    }
    return { access, current, alreadySent };
  }, { isolationLevel: "ReadCommitted" });
}

function providerOutcome(result: Normalized): Normalized {
  // Only an explicit rejection can close a request that may have reached the courier.
  return result.state === "FAILED" && result.code !== "REJECTED" ? { state: "UNCERTAIN", code: result.code } : result;
}

function summarize(result: Normalized) {
  const outcome = result.state === "CONFIRMED" ? "SUCCESS" : result.state === "FAILED" ? "REJECTED" : result.state;
  return { outcome, code: "code" in result ? result.code : undefined } as const;
}

async function providerMutation(runtime: CourierRuntime, access: Access, row: CourierOperation): Promise<Normalized> {
  const adapter = access.adapter;
  if (row.kind === "BOOKING" && adapter.requiresServiceability) {
    try {
      if (!verifyCapability(runtime, adapter.code, access.provider.capabilities, "SERVICEABILITY")) return { state: "FAILED", code: "NOT_SUPPORTED" };
      const available = await serviceability(runtime, access, bookingInput.parse(row.input).snapshot, row.requestId);
      if (!available.available) return { state: "FAILED", code: "REJECTED" };
    } catch { return { state: "FAILED", code: "UNAVAILABLE" }; }
  }
  try {
    return await courierCall(runtime, adapter, method[row.kind], row.requestId, async (signal) => {
      const request = context(access, row.requestId, row.id, signal);
      let result: Normalized;
      switch (row.kind) {
        case "BOOKING": result = bookingResult.parse(await adapter.book!(bookingInput.parse(row.input), request)); break;
        case "PICKUP": result = operationResult.parse(await adapter.pickup!(pickupInput.parse(row.input), request)); break;
        case "CANCELLATION": result = operationResult.parse(await adapter.cancel!(cancellationInput.parse(row.input), request)); break;
      }
      return providerOutcome(redactedResult(result, access.secrets));
    }, summarize);
  } catch (error) { return { state: "UNCERTAIN", code: providerCode(error) }; }
}

export function operationLookup(adapter: Access["adapter"], kind: CourierOperationKind) {
  return kind === "BOOKING" ? adapter.findBooking : kind === "PICKUP" ? adapter.findPickup : adapter.findCancellation;
}

async function lookup(runtime: CourierRuntime, access: Access, row: CourierOperation) {
  const { adapter } = access;
  const find = operationLookup(adapter, row.kind);
  if (!find) return { state: "UNCERTAIN", code: "OPERATOR_REVIEW" } as const;
  return courierCall(runtime, adapter, `${row.kind}_LOOKUP`, row.requestId, async (signal) => {
    const result = await find.call(adapter, { reference: row.id, providerReference: row.providerRef ?? undefined },
      context(access, row.requestId, row.id, signal));
    return providerOutcome(redactedResult((row.kind === "BOOKING" ? bookingResult : operationResult).parse(result), access.secrets));
  }, summarize);
}

async function complete(tx: Prisma.TransactionClient, row: CourierOperation, access: Access, result: Normalized) {
  if (result.state === "CONFIRMED" && row.kind === "BOOKING") {
    if (!("awb" in result)) throw new ProviderFault("INVALID_RESPONSE");
    const { snapshot, serviceCode } = bookingInput.parse(row.input);
    const { weightKg, lengthCm, widthCm, heightCm, declaredValue, currency } = snapshot.assumptions;
    const awbKey = result.awb.toUpperCase();
    const shipment = await tx.shipment.create({ data: { tenantId: row.tenantId, providerId: row.providerId, orderId: row.orderId,
      activeOrderId: row.orderId, state: "BOOKED", environment: access.credential.environment, providerRef: result.reference,
      awb: result.awb, awbKey, serviceCode, weightKg, lengthCm, widthCm, heightCm, declaredValue, currency,
      snapshot: { ...snapshot, items: [] }, items: { createMany: { data: snapshot.items.map(({ line, productName, sku, quantity, unitPrice }) =>
        ({ line, productName, sku, quantity, unitPrice })) } } },
      select: { id: true } });
    await ensureCodSettlement(tx, { tenantId: row.tenantId, providerId: row.providerId, shipmentId: shipment.id, orderId: row.orderId,
      currency, codAmount: snapshot.assumptions.codAmount, actorId: row.actorId, requestId: row.requestId });
    await recordResult(tx, row, "CONFIRMED", null, result.reference, shipment.id);
    await emitNotification(tx, {
      eventKey: `shipment-booked:${shipment.id}`,
      tenantId: row.tenantId,
      category: "SHIPMENT",
      kind: "SHIPMENT_BOOKED",
      title: "Shipment booked",
      body: "Your shipment was confirmed by the courier.",
      link: `/app/shipments/${shipment.id}`,
      email: { templateKey: "general", values: {} },
      correlationId: row.requestId,
    });
    return;
  }
  if (result.state === "CONFIRMED" && row.kind === "CANCELLATION" && row.shipmentId) {
    const shipment = await tx.shipment.findUniqueOrThrow({ where: shipmentKey(row.tenantId, row.shipmentId),
      select: { tracking: { select: { status: true } } } });
    if (terminalTracking(shipment.tracking?.status)) {
      await recordResult(tx, row, "UNCERTAIN", "TRACKING_CONFLICT", result.reference);
      return;
    }
    await tx.shipment.update({ where: shipmentKey(row.tenantId, row.shipmentId), data: { state: "CANCELLED", activeOrderId: null, cancelledAt: new Date() } });
    await cancelSettlement(tx, row.tenantId, row.shipmentId, row.actorId, row.requestId);
    await emitNotification(tx, {
      eventKey: `shipment-cancelled:${row.shipmentId}:${row.id}`,
      tenantId: row.tenantId,
      category: "SHIPMENT",
      kind: "SHIPMENT_CANCELLED",
      title: "Shipment cancelled",
      body: "The shipment cancellation was confirmed by the courier.",
      link: `/app/shipments/${row.shipmentId}`,
      email: { templateKey: "general", values: {} },
      correlationId: row.requestId,
    });
  }
  await recordResult(tx, row, result.state, "code" in result ? result.code : null, "reference" in result ? result.reference : undefined);
}

export async function runCourierOperation(db: PrismaClient, runtime: CourierRuntime, job: BillingJob) {
  try {
    const row = await db.courierOperation.findUniqueOrThrow({ where: { id: job.subjectId } });
    const prepared = await begin(db, runtime, job, row);
    if (!prepared) {
      await finishJob(db, job, row.tenantId, async () => {});
      return { ok: true as const };
    }
    const { access, current, alreadySent } = prepared;
    if (!alreadySent && (!job.leaseUntil || job.leaseUntil.valueOf() - Date.now() <= 2 * runtime.timeoutMs)) {
      throw new ApiError(503, "COURIER_LEASE_TOO_SHORT", "The dispatch lease is no longer sufficient for a courier request.");
    }
    let result: Normalized;
    try {
      result = alreadySent ? await lookup(runtime, access, current) : await providerMutation(runtime, access, current);
    } catch (error) {
      throw new ApiError(503, `COURIER_${providerCode(error)}`, "The courier lookup could not complete.");
    }
    try {
      await finishJob(db, job, row.tenantId, async (tx) => {
        await complete(tx, current, access, result);
        if (terminal(result.state) || (result.state === "UNCERTAIN" && result.code === "OPERATOR_REVIEW")) return;
        if (!operationLookup(access.adapter, current.kind)) return;
        if (Date.now() - (current.dispatchedAt ?? new Date()).valueOf() > 24 * 60 * 60_000) return;
        return new Date(Date.now() + recoveryDelay);
      });
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") throw error;
      await finishJob(db, job, row.tenantId, (tx) => recordResult(tx, current, "UNCERTAIN", "DUPLICATE_AWB"));
    }
    return { ok: true as const };
  } catch (error) {
    const cause = error instanceof ApiError ? error : new ApiError(503, "COURIER_RECONCILIATION_ERROR", "Courier reconciliation could not complete.");
    return { ok: false as const, code: await failJob(db, job, cause) };
  }
}

export async function queueReview(db: Prisma.TransactionClient, runtime: CourierRuntime, actor: TenantActor, row: CourierOperation) {
  const where = { dedupeKey: jobKey(row.id) };
  if (terminal(row.state) || row.state === "QUEUED") throw new ApiError(409, "RECONCILIATION_UNAVAILABLE", "Only uncertain or pending requests can be reconciled.");
  const access = await capability(db, runtime, row.tenantId, row.providerId, method[row.kind]);
  if (access.credential.id !== row.credentialId || access.adapter.version !== row.adapterVersion || !operationLookup(access.adapter, row.kind)) {
    throw new ApiError(409, "RECONCILIATION_UNAVAILABLE", "A verified lookup for the original courier account is required.");
  }
  const { count } = await db.billingJob.updateMany({ where: { ...where, state: { in: ["DEAD", "DONE", "QUEUED"] } },
    data: { state: "QUEUED", attempts: 0, lastError: null, runAt: new Date() } });
  if (!count) throw new ApiError(409, "RECONCILIATION_BUSY", "This courier operation is already being processed.");
  await auditTenant(db, actor, row.tenantId, "COURIER_RECONCILIATION_QUEUED", { operationId: row.id });
}
