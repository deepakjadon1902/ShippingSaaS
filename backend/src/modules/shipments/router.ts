import type { Request, Router } from "express";
import { z } from "zod";
import { businessTimeZone, dateWindow } from "../dashboard/period.js";
import type { Prisma } from "../../generated/prisma/client.js";
import type { CourierOperationKind } from "../../generated/prisma/enums.js";
import { ApiError } from "../../middleware/errors.js";
import { validate } from "../auth/validation.js";
import { claimJob } from "../billing/jobs.js";
import { orderKey } from "../orders/orders.js";
import { actor, empty, id, pagination } from "../tenancy/http.js";
import { missing } from "../tenancy/permissions.js";
import { pageOf, type TenantScope } from "../tenancy/scope.js";
import { capability, credentialSlot, verifyCapability, type CourierRuntime } from "./credentials.js";
import { catalogEvidence } from "./evidence.js";
import { lifecycleSelect, openBooking, shipmentStageFilter, shipmentStages, shipmentWorkflow } from "./lifecycle.js";
import { fetchQuote, operationKey, operationView, orderSnapshot, prepareOperation, runCourierOperation, saveQuote,
  serviceability, shipmentKey, usePermission } from "./operations.js";
import { service } from "./providers.js";

const tenant = (req: Request) => validate(id, req.params.tenantId);
const shipmentId = (req: Request) => validate(id, req.params.shipmentId);
const booking = z.strictObject({ orderId: id, providerId: id, quoteId: id.optional(), serviceCode: service.optional() });
const pricing = z.strictObject({ orderId: id, providerId: id });
const pickup = z.strictObject({ from: z.iso.datetime(), to: z.iso.datetime() });
const cancellation = z.strictObject({ reason: z.enum(["CUSTOMER_REQUEST", "ORDER_CHANGE", "DUPLICATE_REQUEST", "OTHER"]) });
const kind = z.enum(["BOOKING", "PICKUP", "CANCELLATION"]);
const shipmentSelect = { ...lifecycleSelect, id: true, orderId: true, providerId: true, awb: true, serviceCode: true, weightKg: true, lengthCm: true,
  widthCm: true, heightCm: true, declaredValue: true, currency: true, environment: true, bookedAt: true, cancelledAt: true,
  order: { select: { merchantNumber: true } }, provider: { select: { name: true } } } satisfies Prisma.ShipmentSelect;

function shipmentView<T extends Prisma.ShipmentGetPayload<{ select: typeof shipmentSelect }>>(row: T) {
  const { tracking, operations, ...data } = row;
  return { ...data, ...shipmentWorkflow({ state: row.state, tracking, operations }) };
}

export function mountShipments(router: Router, scope: TenantScope, runtime: CourierRuntime) {
  router.get("/shipping/ready", async (req, res) => {
    const tenantId = tenant(req);
    const { cursor, limit } = validate(pagination, req.query);
    const results = await scope.read(actor(res), tenantId, "shipments.read", (tx) => tx.order.findMany({
      where: { tenantId, state: { in: ["CONFIRMED", "READY_TO_SHIP"] }, ...(cursor && { id: { lt: cursor } }),
        shipments: { none: { activeOrderId: { not: null } } }, courierOperations: { none: openBooking } },
      select: { id: true, merchantNumber: true, state: true, postalCode: true, country: true, weightKg: true, lengthCm: true,
        widthCm: true, heightCm: true, paymentMode: true }, orderBy: { id: "desc" }, take: limit + 1,
    }));
    res.json({ data: pageOf(results, limit, (row) => row.id) });
  });
  router.get("/shipping/providers", async (req, res) => {
    const tenantId = tenant(req);
    const { cursor, limit } = validate(pagination, req.query);
    const data = await scope.read(actor(res), tenantId, "couriers.read", async (tx) => {
      const rows = await tx.tenantCourierAssignment.findMany({ where: { tenantId, active: true, ...(cursor && { providerId: { gt: cursor } }) },
        select: { providerId: true, provider: { select: { code: true, enabled: true, name: true, capabilities: {
          select: { kind: true, enabled: true, verifiedAt: true, reference: true }, take: 8 } } } },
        orderBy: { providerId: "asc" }, take: limit + 1 });
      const page = pageOf(rows, limit, (row) => row.providerId);
      const configured = await tx.courierCredential.findMany({ where: { tenantId, activeSlot: { in: page.items.map((row) =>
        credentialSlot(tenantId, row.providerId, runtime.environment)) } }, select: { providerId: true }, take: limit });
      const ready = new Set(configured.map((row) => row.providerId));
      return { ...page, items: page.items.map(({ providerId, provider }) => {
        const adapter = runtime.registry.get(provider.code, runtime.environment);
        const blocked = !provider.enabled ? "PROVIDER_DISABLED" : !adapter ? "UNVERIFIED_CONTRACT" :
          !runtime.vault || !ready.has(providerId) ? "CREDENTIAL_UNAVAILABLE" : null;
        const capabilities = !blocked ? provider.capabilities.filter((value) =>
          verifyCapability(runtime, provider.code, [value], value.kind)).map((record) => record.kind) : [];
        const evidence = catalogEvidence(provider.code);
        return { id: providerId, name: provider.name, capabilities, requiresQuote: adapter?.requiresQuote ?? false,
          availability: capabilities.length ? "CONFIGURED" : "UNAVAILABLE", unavailableReason: capabilities.length ? null : blocked ?? "NO_VERIFIED_CAPABILITIES",
          verificationNote: !capabilities.length ? evidence?.blocker ?? null : null };
      }) };
    });
    res.json({ data });
  });
  router.post("/shipping/serviceability", async (req, res) => {
    validate(empty, req.query);
    const tenantId = tenant(req);
    const input = validate(pricing, req.body);
    const user = actor(res);
    const data = await scope.read(user, tenantId, "couriers.read", async (tx) => {
      const access = await capability(tx, runtime, tenantId, input.providerId, "SERVICEABILITY");
      return { access, order: await orderSnapshot(tx, tenantId, input.orderId, access.credential.pickupPin) };
    });
    res.json({ data: await serviceability(runtime, data.access, data.order.snapshot, user.requestId) });
  });
  router.post("/shipping/quotes", async (req, res) => {
    validate(empty, req.query);
    const tenantId = tenant(req);
    const input = validate(pricing, req.body);
    const user = actor(res);
    const data = await scope.read(user, tenantId, "shipments.create", async (tx) => {
      const access = await capability(tx, runtime, tenantId, input.providerId, "RATES");
      return { access, order: await orderSnapshot(tx, tenantId, input.orderId, access.credential.pickupPin) };
    });
    const quote = await fetchQuote(runtime, data.access, data.order.snapshot, user.requestId);
    const result = await scope.write(user, tenantId, "shipments.create", async (tx) => {
      const current = await capability(tx, runtime, tenantId, input.providerId, "RATES");
      const order = await tx.order.findUniqueOrThrow({ where: orderKey(tenantId, input.orderId), select: { revision: true } });
      if (current.credential.id !== data.access.credential.id || order.revision !== data.order.revision) {
        throw new ApiError(409, "QUOTE_STALE", "The order or courier configuration changed. Request a fresh quote.");
      }
      return saveQuote(tx, tenantId, input.orderId, data.access, data.order, quote);
    });
    res.status(201).json({ data: result });
  });

  const submit = (operation: CourierOperationKind) => async (req: Request, res: import("express").Response) => {
    validate(empty, req.query);
    const tenantId = tenant(req);
    const user = actor(res);
    const key = validate(id, req.get("Idempotency-Key"));
    const input = operation === "BOOKING" ? { kind: operation, ...validate(booking, req.body) } :
      operation === "PICKUP" ? { kind: operation, shipmentId: shipmentId(req), ...validate(pickup, req.body) } :
        { kind: operation, shipmentId: shipmentId(req), ...validate(cancellation, req.body) };
    const result = await scope.write(user, tenantId, usePermission(operation), (tx) => prepareOperation(tx, runtime, user, tenantId, key, input));
    if (result.job) {
      const claimed = await claimJob(scope.db, new Date(), result.job);
      if (claimed) await runCourierOperation(scope.db, runtime, claimed);
    }
    res.status(202).json({ data: await scope.read(user, tenantId, "shipments.read", (tx) =>
      tx.courierOperation.findUniqueOrThrow({ where: operationKey(tenantId, result.id), select: operationView })) });
  };
  router.post("/shipping/bookings", submit("BOOKING"));
  router.post("/shipments/:shipmentId/pickups", submit("PICKUP"));
  router.post("/shipments/:shipmentId/cancel", submit("CANCELLATION"));
  router.get("/shipping/operations", async (req, res) => {
    const tenantId = tenant(req);
    const input = validate(pagination.extend({ kind: kind.optional(), shipmentId: id.optional(), orderId: id.optional(),
      state: z.enum(["QUEUED", "DISPATCHING", "UNCERTAIN", "PENDING", "CONFIRMED", "FAILED"]).optional() }), req.query);
    const rows = await scope.read(actor(res), tenantId, "shipments.read", (tx) => tx.courierOperation.findMany({
      where: { tenantId, kind: input.kind, shipmentId: input.shipmentId, orderId: input.orderId, state: input.state,
        ...(input.cursor && { id: { lt: input.cursor } }) },
      orderBy: { id: "desc" }, take: input.limit + 1, select: operationView }));
    res.json({ data: pageOf(rows, input.limit, (row) => row.id) });
  });
  router.get("/shipping/operations/:operationId", async (req, res) => {
    validate(empty, req.query);
    const tenantId = tenant(req);
    const operationId = validate(id, req.params.operationId);
    const row = await scope.read(actor(res), tenantId, "shipments.read", (tx) =>
      tx.courierOperation.findUnique({ where: operationKey(tenantId, operationId), select: { ...operationView,
        events: { orderBy: { createdAt: "desc" }, take: 25, select: { state: true, code: true, createdAt: true } } } }));
    if (!row) throw missing();
    res.json({ data: row });
  });
  router.get("/shipments", async (req, res) => {
    const tenantId = tenant(req);
    const { cursor, limit, from, to, state, status, providerId, q } = validate(pagination.extend({ from: z.iso.date().optional(), to: z.iso.date().optional(),
      status: z.enum(shipmentStages).optional(),
      state: z.enum(["BOOKED", "CANCELLED"]).optional(), providerId: id.optional(),
      q: z.string().trim().min(1).max(120).optional() }).refine(({ from, to }) => !from || !to || from <= to,
      { path: ["to"], message: `Choose an end date on or after the start date (${businessTimeZone}).` }), req.query);
    const rows = await scope.read(actor(res), tenantId, "shipments.read", (tx) => tx.shipment.findMany({
      where: { tenantId, state, providerId, ...(status && { AND: shipmentStageFilter(status) }),
        ...(q && { OR: [
          { awb: { contains: q } },
          { order: { merchantNumber: { contains: q } } },
          { order: { customerName: { contains: q } } },
          { order: { customerPhone: { contains: q } } },
        ] }),
        ...(from || to ? { bookedAt: dateWindow(from, to, true) } : {}), ...(cursor && { id: { lt: cursor } }) },
      orderBy: { id: "desc" }, take: limit + 1, select: shipmentSelect }));
    res.json({ data: pageOf(rows.map(shipmentView), limit, (row) => row.id) });
  });
  router.get("/shipments/:shipmentId", async (req, res) => {
    validate(empty, req.query);
    const tenantId = tenant(req);
    const resourceId = shipmentId(req);
    const data = await scope.read(actor(res), tenantId, "shipments.read", async (tx) => {
      const row = await tx.shipment.findUnique({ where: shipmentKey(tenantId, resourceId), select: { ...shipmentSelect, items: {
        select: { line: true, sku: true, productName: true, quantity: true, unitPrice: true }, orderBy: { line: "asc" }, take: 50 } } });
      if (!row) throw missing();
      const activeOperation = await tx.courierOperation.findUnique({ where: { tenantId_activeKey: { tenantId, activeKey: `ship:${resourceId}` } },
        select: { id: true, kind: true, state: true } });
      return { ...shipmentView(row), activeOperation };
    });
    res.json({ data });
  });
}
