import type { Request, RequestHandler, Response, Router } from "express";
import { zipSync } from "fflate";
import { z } from "zod";
import type { Prisma } from "../../generated/prisma/client.js";
import { ApiError } from "../../middleware/errors.js";
import { validate } from "../auth/validation.js";
import { auditPlatform } from "../onboarding/history.js";
import { actor, empty, id, pagination } from "../tenancy/http.js";
import { missing, type PlatformPermission } from "../tenancy/permissions.js";
import { authorizePlatformWrite } from "../tenancy/platform-access.js";
import { auditTenant, lockTenant, pageOf, type TenantActor, type TenantScope } from "../tenancy/scope.js";
import { availableForLabel, confirmedShipment, createLabelBatch, effectiveState, labelInput, providerLabelCapability,
  retryCandidate, retryShippingLabel, type LabelRuntime } from "./labels.js";
import { labelMediaType } from "./storage.js";

const tenant = (req: Request) => validate(id, req.params.tenantId);
const labelId = (req: Request) => validate(id, req.params.labelId);
const batchId = (req: Request) => validate(id, req.params.batchId);
const manage = "platform.couriers.manage";
const labelState = z.enum(["PENDING", "PROCESSING", "READY", "FAILED", "UNAVAILABLE", "EXPIRED"]);
const types = z.enum(["MERCHANT_BRANDED", "OFFICIAL_COURIER"]);
const historyQuery = pagination.extend({ type: types.optional(), state: labelState.optional() });
const readable = { id: true, shipmentId: true, type: true, format: true, state: true, filename: true, errorCode: true,
  widthPt: true, heightPt: true, pageCount: true, byteSize: true, expiresAt: true, createdAt: true, dispatchMode: true,
  shipment: { select: { awb: true, order: { select: { merchantNumber: true } }, provider: { select: { name: true } } } },
} satisfies Prisma.ShippingLabelSelect;
type LabelRecord = Prisma.ShippingLabelGetPayload<{ select: typeof readable }>;
const batchSelect = { id: true, type: true, format: true, createdAt: true,
  items: { orderBy: { position: "asc" }, take: 20, select: { position: true, rejection: true, label: { select: readable } } },
} satisfies Prisma.LabelBatchSelect;
type BatchRecord = Prisma.LabelBatchGetPayload<{ select: typeof batchSelect }>;

function labelView({ shipment, dispatchMode, ...row }: LabelRecord) {
  return { ...row, state: effectiveState(row), awb: shipment.awb, order: shipment.order.merchantNumber,
    provider: row.type === "OFFICIAL_COURIER" ? shipment.provider.name : null,
    canRetry: retryCandidate(row.errorCode) && dispatchMode !== "MAY_CREATE",
  };
}

function batchView(row: BatchRecord) {
  const items = row.items.map((item) => ({ position: item.position, rejection: item.rejection, label: item.label ? labelView(item.label) : null }));
  const ready = items.filter((item) => item.label?.state === "READY").length;
  const pending = items.filter((item) => item.label?.state === "PENDING" || item.label?.state === "PROCESSING").length;
  return { ...row, items, ready, pending, failed: items.length - ready - pending };
}

async function loadBatch(tx: Prisma.TransactionClient, tenantId: string, id: string) {
  const row = await tx.labelBatch.findUnique({ where: { tenantId_id: { tenantId, id } }, select: batchSelect });
  if (!row) throw missing();
  return batchView(row);
}

function sendFile(res: Response, mime: string, name: string, bytes: Uint8Array) {
  if (!/^[a-z0-9-]{1,92}\.(pdf|zip)$/.test(name)) throw new ApiError(503, "LABEL_STORAGE_FAILURE", "The file is unavailable.");
  res.set({ "Cache-Control": "private, no-store, max-age=0", "Content-Type": mime,
    "Content-Disposition": `attachment; filename="${name}"`, "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer",
    "Content-Length": String(bytes.byteLength) }).end(bytes);
}

const storageError = () => new ApiError(503, "LABEL_STORAGE_FAILURE", "The stored label could not be opened.");
const notReady = () => new ApiError(409, "LABEL_NOT_READY", "This label is not available for printing or download.");

async function openFile(tx: Prisma.TransactionClient, runtime: LabelRuntime, user: TenantActor, tenantId: string, label: string) {
  const document = await tx.shippingLabel.findUnique({ where: { tenantId_id: { tenantId, id: label } },
    select: { filename: true, mimeType: true, state: true, expiresAt: true, byteSize: true } });
  if (!document) throw missing();
  if (effectiveState(document) !== "READY") throw notReady();
  const asset = await tx.shippingLabelAsset.findUnique({ where: { tenantId_labelId: { tenantId, labelId: label } } });
  try {
    if (!runtime.vault || !asset || document.mimeType !== labelMediaType || !document.byteSize) throw storageError();
    const bytes = runtime.vault.open(asset);
    if (bytes.byteLength !== document.byteSize) throw storageError();
    return { filename: document.filename, bytes };
  } catch (error) {
    if (!(error instanceof ApiError) || error.code !== "LABEL_STORAGE_FAILURE") throw error;
    await auditTenant(tx, user, tenantId, "SHIPPING_LABEL_STORAGE_READ_FAILED", { labelId: label });
    return null;
  }
}

function statusFilter(state?: z.infer<typeof labelState>): Prisma.ShippingLabelWhereInput {
  if (state === "READY") return { state, expiresAt: { gt: new Date() } };
  if (state === "EXPIRED") return { OR: [{ state }, { state: "READY", expiresAt: { lte: new Date() } }] };
  return { state };
}

export function mountLabels(router: Router, scope: TenantScope, runtime: LabelRuntime) {
  router.get("/labels/shipments", async (req, res) => {
    const tenantId = tenant(req);
    const { cursor, limit } = validate(pagination, req.query);
    const data = await scope.read(actor(res), tenantId, "labels.read", async (tx) => {
      const rows = await tx.shipment.findMany({ where: { tenantId, state: "BOOKED", ...(cursor && { id: { lt: cursor } }) },
        select: confirmedShipment, orderBy: { id: "desc" }, take: limit + 1 });
      return { ...pageOf(rows.map((shipment) => ({ id: shipment.id, order: shipment.order.merchantNumber, awb: shipment.awb,
        provider: shipment.provider.name, merchantError: availableForLabel(runtime, shipment, "MERCHANT_BRANDED"),
        officialError: availableForLabel(runtime, shipment, "OFFICIAL_COURIER"),
      })), limit, (row) => row.id), storageAvailable: !!runtime.vault };
    });
    res.json({ data });
  });
  router.get("/labels", async (req, res) => {
    const tenantId = tenant(req);
    const { cursor, limit, state, type } = validate(historyQuery, req.query);
    const data = await scope.read(actor(res), tenantId, "labels.read", async (tx) => {
      const anchor = cursor && await tx.shippingLabel.findUnique({ where: { tenantId_id: { tenantId, id: cursor } }, select: { createdAt: true } });
      if (cursor && !anchor) throw missing();
      const rows = await tx.shippingLabel.findMany({ where: { tenantId, type, AND: [statusFilter(state),
        ...(anchor && cursor ? [{ OR: [{ createdAt: { lt: anchor.createdAt } }, { createdAt: anchor.createdAt, id: { lt: cursor } }] }] : []),
      ] }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: limit + 1, select: readable });
      return pageOf(rows.map(labelView), limit, (row) => row.id);
    });
    res.json({ data });
  });
  router.get("/labels/batches", async (req, res) => {
    const tenantId = tenant(req);
    const { cursor, limit } = validate(pagination, req.query);
    const data = await scope.read(actor(res), tenantId, "labels.read", async (tx) => {
      const anchor = cursor && await tx.labelBatch.findUnique({ where: { tenantId_id: { tenantId, id: cursor } }, select: { createdAt: true } });
      if (cursor && !anchor) throw missing();
      const rows = await tx.labelBatch.findMany({ where: { tenantId, ...(anchor && cursor && {
        OR: [{ createdAt: { lt: anchor.createdAt } }, { createdAt: anchor.createdAt, id: { lt: cursor } }],
      }) }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: Math.min(limit, 25) + 1, select: batchSelect });
      return pageOf(rows.map(batchView), Math.min(limit, 25), (row) => row.id);
    });
    res.json({ data });
  });
  router.get("/labels/batches/:batchId", async (req, res) => {
    const tenantId = tenant(req);
    const target = batchId(req);
    validate(empty, req.query);
    const data = await scope.read(actor(res), tenantId, "labels.read", (tx) => loadBatch(tx, tenantId, target));
    res.json({ data });
  });
  router.post("/labels/batches", async (req, res) => {
    const tenantId = tenant(req);
    const key = validate(id, req.get("Idempotency-Key"));
    const input = validate(labelInput, req.body);
    const user = actor(res);
    validate(empty, req.query);
    const batch = await scope.write(user, tenantId, "labels.create", (tx) => createLabelBatch(tx, runtime, user, tenantId, key, input));
    res.status(202).json({ data: { id: batch } });
  });
  router.post("/labels/:labelId/retry", async (req, res) => {
    const tenantId = tenant(req);
    const target = labelId(req);
    const user = actor(res);
    validate(empty, req.query);
    validate(empty, req.body ?? {});
    await scope.write(user, tenantId, "labels.create", async (tx) => {
      const label = await tx.shippingLabel.findUnique({ where: { tenantId_id: { tenantId, id: target } } });
      if (!label) throw missing();
      if (label.dispatchMode === "MAY_CREATE") throw new ApiError(409, "LABEL_RETRY_UNAVAILABLE", "Platform review is required for this label.");
      await retryShippingLabel(tx, runtime, label);
      await auditTenant(tx, user, tenantId, "SHIPPING_LABEL_RETRY_QUEUED", { labelId: target });
    });
    res.status(204).end();
  });
  router.get("/labels/:labelId/file", async (req, res) => {
    const tenantId = tenant(req);
    const target = labelId(req);
    const user = actor(res);
    validate(empty, req.query);
    const file = await scope.write(user, tenantId, "labels.print", async (tx) => {
      const result = await openFile(tx, runtime, user, tenantId, target);
      if (result) await auditTenant(tx, user, tenantId, "SHIPPING_LABEL_DOWNLOADED", { labelId: target });
      return result;
    });
    if (!file) throw storageError();
    sendFile(res, labelMediaType, file.filename, file.bytes);
  });
  router.post("/labels/:labelId/print", async (req, res) => {
    const tenantId = tenant(req);
    const target = labelId(req);
    const user = actor(res);
    validate(empty, req.query);
    validate(empty, req.body ?? {});
    await scope.write(user, tenantId, "labels.print", async (tx) => {
      const row = await tx.shippingLabel.findUnique({ where: { tenantId_id: { tenantId, id: target } }, select: { state: true, expiresAt: true } });
      if (!row) throw missing();
      if (effectiveState(row) !== "READY") throw notReady();
      await auditTenant(tx, user, tenantId, "SHIPPING_LABEL_PRINT_REQUESTED", { labelId: target });
    });
    res.status(204).end();
  });
  router.get("/labels/batches/:batchId/archive", async (req, res) => {
    const tenantId = tenant(req);
    const target = batchId(req);
    const user = actor(res);
    validate(empty, req.query);
    const contents = await scope.write(user, tenantId, "labels.print", async (tx) => {
      const batch = await loadBatch(tx, tenantId, target);
      if (batch.pending) throw new ApiError(409, "LABEL_BATCH_PENDING", "Wait for all batch items to finish.");
      const files: Record<string, Uint8Array> = {};
      const summary = ["position,label_id,status,error"];
      for (const item of batch.items) {
        const row = item.label;
        let state = row?.state ?? "UNAVAILABLE";
        let failure = row?.errorCode ?? item.rejection ?? "";
        if (row?.state === "READY") {
          const pdf = await openFile(tx, runtime, user, tenantId, row.id);
          if (pdf) files[`${String(item.position).padStart(2, "0")}-${pdf.filename}`] = pdf.bytes;
          else { state = "UNAVAILABLE"; failure = "LABEL_STORAGE_FAILURE"; }
        }
        summary.push([item.position, row?.id ?? "", state, failure].join(","));
      }
      files["summary.csv"] = Buffer.from(summary.join("\r\n") + "\r\n", "utf8");
      await auditTenant(tx, user, tenantId, "SHIPPING_LABEL_BATCH_DOWNLOADED", { batchId: target, count: Object.keys(files).length - 1 });
      return files;
    });
    sendFile(res, "application/zip", `labels-${target}.zip`, zipSync(contents, { level: 0 }));
  });
}

export function mountLabelAdmin(router: Router, scope: TenantScope, requirePermission: (permission: PlatformPermission) => RequestHandler,
  runtime: LabelRuntime) {
  const db = scope.db;
  const allowed = requirePermission(manage);
  router.get("/labels", allowed, async (req, res) => {
    validate(empty, req.query);
    const now = new Date();
    const since = new Date(now.valueOf() - 86_400_000);
    const [volume, queue, batches, states, providers, failures, storageReads] = await Promise.all([
      db.shippingLabel.count({ where: { createdAt: { gte: since } } }),
      db.billingJob.groupBy({ by: ["state"], where: { kind: "LABEL_GENERATE" }, _count: true }),
      db.labelBatch.count({ where: { items: { some: { label: { state: { in: ["PENDING", "PROCESSING"] } } } } } }),
      db.shippingLabel.groupBy({ by: ["state"], where: { OR: [{ state: "UNAVAILABLE" }, { state: "EXPIRED" },
        { state: "READY", expiresAt: { lte: now } }] }, _count: true }),
      db.courierProvider.findMany({ orderBy: { name: "asc" }, select: {
        id: true, name: true, code: true, enabled: true, capabilities: { where: { kind: "LABEL_RETRIEVAL" } },
      } }),
      db.tenantAuditEvent.findMany({ where: { action: "SHIPPING_LABEL_ATTEMPT_FAILED", createdAt: { gte: since } },
        select: { detail: true }, orderBy: { createdAt: "desc" }, take: 500 }),
      db.tenantAuditEvent.count({ where: { action: "SHIPPING_LABEL_STORAGE_READ_FAILED", createdAt: { gte: since } } }),
    ]);
    const codeOf = (detail: Prisma.JsonValue | null) => detail && typeof detail === "object" && !Array.isArray(detail) ? detail.errorCode : null;
    res.json({ data: { volume, batches, storageAvailable: !!runtime.vault, attemptsFailedSample: failures.length,
      pending: queue.filter((row) => row.state === "QUEUED" || row.state === "RUNNING").reduce((sum, row) => sum + row._count, 0),
      dead: queue.find((row) => row.state === "DEAD")?._count ?? 0,
      expired: states.filter((row) => row.state === "EXPIRED" || row.state === "READY").reduce((sum, row) => sum + row._count, 0),
      unavailable: states.find((row) => row.state === "UNAVAILABLE")?._count ?? 0,
      storageFailures: storageReads + failures.filter((row) => codeOf(row.detail) === "LABEL_STORAGE_FAILURE").length,
      providerFailures: failures.filter((row) => ["INVALID_PROVIDER_PDF", "PROVIDER_TEMPORARY", "PROVIDER_UNCERTAIN",
        "UNSAFE_PROVIDER_URL", "PROVIDER_LABEL_EXPIRED"].some((code) => code === codeOf(row.detail))).length,
      providers: providers.map((row) => ({ id: row.id, name: row.name, state: providerLabelCapability(runtime, row) })),
    } });
  });
  router.get("/labels/failed", allowed, async (req, res) => {
    const { cursor, limit } = validate(pagination, req.query);
    const rows = await db.billingJob.findMany({ where: { kind: "LABEL_GENERATE", lastError: { not: null },
      ...(cursor && { id: { lt: cursor } }) }, orderBy: { id: "desc" }, take: limit + 1,
      select: { id: true, subjectId: true, state: true, attempts: true, lastError: true, updatedAt: true } });
    const labels = await db.shippingLabel.findMany({ where: { id: { in: rows.map((row) => row.subjectId) } }, select: {
      id: true, type: true, dispatchMode: true, dispatchVersion: true, shipment: { select: { provider: { select: { code: true } } } },
    } });
    res.json({ data: pageOf(rows.map(({ subjectId, ...row }) => {
      const label = labels.find((item) => item.id === subjectId);
      const adapter = label && runtime.courier.registry.get(label.shipment.provider.code, runtime.courier.environment);
      return { ...row, labelId: subjectId, type: label?.type ?? null, canRetry: !!label && row.state === "DEAD" && retryCandidate(row.lastError) &&
        (label.dispatchMode !== "MAY_CREATE" || (!!adapter?.findLabel && adapter.version === label.dispatchVersion)) };
    }), limit, (row) => row.id) });
  });
  router.post("/labels/:labelId/retry", allowed, async (req, res) => {
    const target = labelId(req);
    validate(empty, req.query);
    validate(empty, req.body ?? {});
    await db.$transaction(async (tx) => {
      const label = await tx.shippingLabel.findUnique({ where: { id: target } });
      if (!label) throw missing();
      await lockTenant(tx, label.tenantId);
      const admin = await authorizePlatformWrite(tx, scope, actor(res), manage);
      const current = await tx.shippingLabel.findUniqueOrThrow({ where: { id: target } });
      await retryShippingLabel(tx, runtime, current);
      await auditPlatform(tx, admin, "SHIPPING_LABEL_ADMIN_RETRY_QUEUED", { labelId: target, type: current.type }, current.tenantId);
    }, { isolationLevel: "ReadCommitted" });
    res.status(204).end();
  });
}
