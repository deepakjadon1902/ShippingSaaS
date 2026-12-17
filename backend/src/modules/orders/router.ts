import { raw, type Request, type RequestHandler, type Router } from "express";
import { z } from "zod";
import { ApiError } from "../../middleware/errors.js";
import { validate } from "../auth/validation.js";
import { claimJob } from "../billing/jobs.js";
import { actor, empty, id, pagination } from "../tenancy/http.js";
import type { PlatformPermission, TenantPermission } from "../tenancy/permissions.js";
import { pageOf, type TenantScope } from "../tenancy/scope.js";
import { confirmImport, currentUpload, fileDigest, importById, importHistory, importView, prepareImport, previewRows, runOrderImportJob } from "./imports.js";
import { changeOrder, createOrder, duplicateDraft, once, orderById, orderDetails, orderExportRows, orderList, reopenOrder, updateDraft } from "./orders.js";
import { bulkInput, filters, merchantNumber, orderInput, revision, transitionInput } from "./validation.js";
import { candidatesFrom, orderColumns, reportWorkbook, supportedMapping, templateWorkbook } from "./workbook.js";
import { maxColumns, xlsxType, type ImportLimits } from "./workbook-safety.js";

const tenant = (req: Request) => validate(id, req.params.tenantId);
const order = (req: Request) => validate(id, req.params.orderId);
const importId = (req: Request) => validate(id, req.params.importId);
const command = (req: Request) => validate(id, req.get("Idempotency-Key"));
const orderListQuery = filters.safeExtend(pagination.shape);
const transition = z.strictObject({ revision, change: transitionInput });
const uploadQuery = z.strictObject({ filename: z.string().min(5).max(240), mapping: z.string().max(2_500).optional() });
const rowQuery = z.strictObject({ after: z.coerce.number().int().min(0).max(12_000).default(0), limit: pagination.shape.limit });
const changePermission = (to: string): TenantPermission => to === "CANCELLED" ? "orders.delete" : "orders.update";
let inFlightUploads = 0;

export function mountOrders(router: Router, scope: TenantScope, limits: ImportLimits) {
  const rawWorkbook = raw({ type: xlsxType, limit: limits.bytes, inflate: false });
  router.get("/orders", async (req, res) => {
    const tenantId = tenant(req);
    const query = validate(orderListQuery, req.query);
    res.json({ data: await scope.read(actor(res), tenantId, "orders.read", (tx) => orderList(tx, tenantId, query)) });
  });
  router.get("/orders/export", async (req, res) => {
    const tenantId = tenant(req);
    const query = validate(filters, req.query);
    const rows = await scope.read(actor(res), tenantId, "orders.export", (tx) => orderExportRows(tx, tenantId, query));
    const book = await reportWorkbook("Orders", ["Merchant order number", "Customer name", "Customer phone", "State", "Payment mode", "Total (INR)", "COD amount (INR)", "Created at (UTC)"],
      rows.map((row) => [row.merchantNumber, row.customerName, row.customerPhone, row.state, row.paymentMode,
        Number(row.total), row.codAmount ? Number(row.codAmount) : "", row.createdAt.toISOString()]));
    res.attachment("orders.xlsx").type(xlsxType).send(book);
  });
  router.post("/orders", async (req, res) => {
    validate(empty, req.query);
    const tenantId = tenant(req);
    const key = command(req);
    const user = actor(res);
    const input = validate(orderInput, req.body, true);
    const id = await scope.write(user, tenantId, "orders.create", (db) => once(db, user, tenantId, key, ["create", input], () => createOrder(db, user, tenantId, input)));
    res.status(201).json({ data: { id } });
  });
  router.patch("/orders/bulk", async (req, res) => {
    validate(empty, req.query);
    const tenantId = tenant(req);
    const key = command(req);
    const user = actor(res);
    const input = validate(bulkInput, req.body);
    await scope.write(user, tenantId, changePermission(input.change.to), (db) => once(db, user, tenantId, key, ["bulk", input], async () => {
      for (const row of input.orders) await changeOrder(db, user, tenantId, row.id, row.revision, input.change);
      return null;
    }));
    res.status(204).end();
  });
  router.get("/orders/:orderId", async (req, res) => {
    validate(empty, req.query);
    const tenantId = tenant(req);
    res.json({ data: await scope.read(actor(res), tenantId, "orders.read", (tx) => orderDetails(tx, tenantId, order(req))) });
  });
  router.get("/orders/:orderId/history", async (req, res) => {
    const tenantId = tenant(req);
    const orderId = order(req);
    const query = validate(z.strictObject({ before: z.coerce.number().int().min(1).max(2_000_000_000).optional(), limit: pagination.shape.limit }), req.query);
    const page = await scope.read(actor(res), tenantId, "orders.read", async (tx) => {
      await orderById(tx, tenantId, orderId);
      const rows = await tx.orderEvent.findMany({ where: { tenantId, orderId, ...(query.before && { revision: { lt: query.before } }) },
        select: { revision: true, action: true, from: true, to: true, createdAt: true, actor: { select: { name: true } } },
        orderBy: { revision: "desc" }, take: query.limit + 1 });
      return pageOf(rows, query.limit, (row) => String(row.revision));
    });
    res.json({ data: page });
  });
  router.put("/orders/:orderId", async (req, res) => {
    validate(empty, req.query);
    const tenantId = tenant(req);
    const orderId = order(req);
    const user = actor(res);
    const key = command(req);
    const input = validate(z.strictObject({ revision, order: orderInput }), req.body, true);
    await scope.write(user, tenantId, "orders.update", (db) => once(db, user, tenantId, key, ["edit", orderId, input],
      () => updateDraft(db, user, tenantId, orderId, input.revision, input.order)));
    res.status(204).end();
  });
  router.patch("/orders/:orderId/state", async (req, res) => {
    validate(empty, req.query);
    const tenantId = tenant(req);
    const orderId = order(req);
    const user = actor(res);
    const key = command(req);
    const input = validate(transition, req.body);
    await scope.write(user, tenantId, changePermission(input.change.to), (db) => once(db, user, tenantId, key, ["state", orderId, input],
      () => changeOrder(db, user, tenantId, orderId, input.revision, input.change)));
    res.status(204).end();
  });
  router.post("/orders/:orderId/reopen", async (req, res) => {
    validate(empty, req.query);
    const tenantId = tenant(req);
    const orderId = order(req);
    const user = actor(res);
    const key = command(req);
    const input = validate(z.strictObject({ revision }), req.body);
    await scope.write(user, tenantId, "orders.update", (tx) => once(tx, user, tenantId, key, ["reopen", orderId, input.revision],
      () => reopenOrder(tx, user, tenantId, orderId, input.revision)));
    res.status(204).end();
  });
  router.post("/orders/:orderId/duplicate", async (req, res) => {
    validate(empty, req.query);
    const tenantId = tenant(req);
    const orderId = order(req);
    const key = command(req);
    const user = actor(res);
    const input = validate(z.strictObject({ merchantNumber }), req.body);
    const id = await scope.write(user, tenantId, "orders.create", (db) => once(db, user, tenantId, key, ["duplicate", orderId, input],
      () => duplicateDraft(db, user, tenantId, orderId, input.merchantNumber)));
    res.status(201).json({ data: { id } });
  });

  router.get("/order-imports/config", async (req, res) => {
    validate(empty, req.query);
    await scope.context(scope.db, actor(res), tenant(req), "orders.create");
    res.json({ data: { ...limits, maxColumns, columns: orderColumns.map(({ field, title, required }) => ({ field, title, required: Boolean(required) })) } });
  });
  router.get("/order-imports/template", async (req, res) => {
    validate(empty, req.query);
    await scope.context(scope.db, actor(res), tenant(req), "orders.create");
    res.attachment("order-import-template.xlsx").type(xlsxType).send(await templateWorkbook());
  });
  router.get("/order-imports", async (req, res) => {
    const tenantId = tenant(req);
    const query = validate(pagination, req.query);
    res.json({ data: await scope.read(actor(res), tenantId, "orders.create", (db) => importHistory(db, tenantId, query)) });
  });
  router.post("/order-imports/preview", async (req, res) => {
    const tenantId = tenant(req);
    const current = actor(res);
    await scope.context(scope.db, current, tenantId, "orders.create");
    const query = validate(uploadQuery, req.query);
    const original = query.filename.split(/[\\/]/).at(-1) ?? "";
    if (!/\.xlsx$/i.test(original) || !req.is(xlsxType)) throw new ApiError(415, "WORKBOOK_TYPE_UNSUPPORTED", "Upload an .xlsx workbook.");
    if (inFlightUploads >= 2) throw new ApiError(503, "WORKBOOK_UPLOAD_BUSY", "Try uploading again in a few seconds.", { retryAfter: 5 });
    inFlightUploads++;
    try {
      await new Promise<void>((resolve, reject) => rawWorkbook(req, res, (error?: unknown) => error ? reject(error) : resolve()));
      if (!Buffer.isBuffer(req.body)) throw new ApiError(422, "WORKBOOK_EMPTY", "Choose a workbook to upload.");
      const bytes = req.body;
      let rawMapping: unknown = {};
      if (query.mapping !== undefined) {
        try { rawMapping = JSON.parse(query.mapping); } catch { throw new ApiError(422, "WORKBOOK_MAPPING_INVALID", "Check the column mapping."); }
      }
      const mapping = validate(supportedMapping, rawMapping);
      const digest = fileDigest(bytes, mapping);
      const existing = await scope.read(current, tenantId, "orders.create", (db) => currentUpload(db, tenantId, digest));
      let row = existing;
      if (!row) {
        const candidates = await candidatesFrom(bytes, limits, mapping);
        const filename = original.replace(/[^\p{L}\p{N}_. -]/gu, "_").replace(/\.xlsx$/i, "").trim().slice(0, 115) + ".xlsx";
        row = await scope.write(current, tenantId, "orders.create", (db) =>
          prepareImport(db, current, tenantId, { digest, filename, fileSize: bytes.length }, candidates));
      }
      const saved = row;
      res.status(existing ? 200 : 201).json({ data: await scope.read(current, tenantId, "orders.create", (db) => importView(db, saved)) });
    } finally { inFlightUploads--; }
  });
  router.get("/order-imports/:importId", async (req, res) => {
    validate(empty, req.query);
    const tenantId = tenant(req);
    res.json({ data: await scope.read(actor(res), tenantId, "orders.create", async (db) => importView(db, await importById(db, tenantId, importId(req)))) });
  });
  router.get("/order-imports/:importId/rows", async (req, res) => {
    const tenantId = tenant(req);
    const job = importId(req);
    const query = validate(rowQuery, req.query);
    res.json({ data: await scope.read(actor(res), tenantId, "orders.create", (db) => previewRows(db, tenantId, job, query.after, query.limit)) });
  });
  router.get("/order-imports/:importId/failed", async (req, res) => {
    validate(empty, req.query);
    const tenantId = tenant(req);
    const job = importId(req);
    const failed = await scope.read(actor(res), tenantId, "orders.create", (db) => previewRows(db, tenantId, job, 0, 1000, true));
    const issue = z.array(z.object({ field: z.string(), message: z.string() }));
    const book = await reportWorkbook("Failed order rows", ["Worksheet", "Row", "Merchant order number", "Status", "Errors"], failed.items.map((row) => [
      row.sheet, row.row, row.merchantNumber ?? "", row.state,
      (issue.safeParse(row.errors).data ?? []).map((entry) => `${entry.field}: ${entry.message}`).join("; "),
    ]));
    res.attachment("failed-order-rows.xlsx").type(xlsxType).send(book);
  });
  router.post("/order-imports/:importId/confirm", async (req, res) => {
    validate(empty, req.query);
    validate(empty, req.body ?? {});
    const tenantId = tenant(req);
    const job = importId(req);
    const user = actor(res);
    const workId = await scope.write(user, tenantId, "orders.create", (db) => confirmImport(db, user, tenantId, job));
    if (workId) {
      const work = await claimJob(scope.db, new Date(), workId);
      if (work) await runOrderImportJob(scope.db, work);
    }
    const detail = await scope.read(user, tenantId, "orders.create", async (db) => importView(db, await importById(db, tenantId, job)));
    res.status(detail.state === "QUEUED" || detail.state === "PROCESSING" ? 202 : 200).json({ data: detail });
  });
}

export function mountImportAdmin(router: Router, scope: TenantScope, permission: (permission: PlatformPermission) => RequestHandler) {
  router.get("/order-imports/jobs", permission("platform.settings.manage"), async (req, res) => {
    const { cursor, limit, state } = validate(pagination.extend({ state: z.enum(["QUEUED", "RUNNING", "DONE", "DEAD"]).default("DEAD") }), req.query);
    const jobs = await scope.db.billingJob.findMany({ where: { kind: "ORDER_IMPORT", state, ...(cursor && { id: { gt: cursor } }) },
      select: { id: true, subjectId: true, state: true, attempts: true, lastError: true, runAt: true }, take: limit + 1, orderBy: { id: "asc" } });
    res.json({ data: pageOf(jobs, limit, (job) => job.id) });
  });
}
