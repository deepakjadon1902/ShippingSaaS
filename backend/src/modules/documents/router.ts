import { raw, Router, type Request, type RequestHandler, type Response } from "express";
import { ApiError } from "../../middleware/errors.js";
import { validate } from "../auth/validation.js";
import { authorizePlatformWrite } from "../tenancy/platform-access.js";
import { actor, empty, id } from "../tenancy/http.js";
import type { PlatformPermission } from "../tenancy/permissions.js";
import { TenantScope } from "../tenancy/scope.js";
import { DocumentVault } from "./storage.js";
import { auditDocumentDownload, listDocuments, readDocument, saveDocument, documentQuery } from "./service.js";

const documentId = (req: Request) => validate(id, req.params.documentId);
const tenantId = (req: Request) => validate(id, req.params.tenantId);

function uploadBytes(req: Request) {
  if (!Buffer.isBuffer(req.body)) throw new ApiError(422, "DOCUMENT_EMPTY", "Choose a legal business document to upload.");
  return req.body;
}

function sendDocument(res: Response, file: { originalFilename: string; mimeType: string; bytes: Buffer }) {
  const filename = file.originalFilename.replace(/[\r\n"\\]/g, "_");
  res.set({
    "Cache-Control": "private, no-store, max-age=0",
    "Content-Type": file.mimeType,
    "Content-Disposition": `attachment; filename="${filename}"`,
    "Content-Length": String(file.bytes.length),
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
  }).end(file.bytes);
}

export function mountTenantDocuments(router: Router, scope: TenantScope, vault?: DocumentVault) {
  const upload = raw({ type: () => true, limit: 10 * 1024 * 1024 - 1, inflate: false });
  router.get("/documents", async (req, res) => {
    validate(empty, req.query);
    const current = actor(res);
    const tenant = tenantId(req);
    res.json({ data: await scope.read(current, tenant, "tenant.onboarding.read", (db) => listDocuments(db, tenant)) });
  });
  router.post("/documents", upload, async (req, res) => {
    const input = validate(documentQuery, req.query);
    const current = actor(res);
    const tenant = tenantId(req);
    const result = await scope.write(current, tenant, "tenant.onboarding.submit", (db) =>
      saveDocument(db, current, tenant, input, uploadBytes(req), req.get("Content-Type") ?? "", vault));
    res.status(201).json({ data: result });
  });
  router.get("/documents/:documentId/download", async (req, res) => {
    validate(empty, req.query);
    const current = actor(res);
    const tenant = tenantId(req);
    const file = await scope.read(current, tenant, "tenant.onboarding.read", async (db) => {
      const result = await readDocument(db, tenant, documentId(req), vault);
      await auditDocumentDownload(db, current, tenant, documentId(req));
      return result;
    });
    sendDocument(res, file);
  });
}

export function mountPlatformDocuments(router: Router, scope: TenantScope, requirePermission: (permission: PlatformPermission) => RequestHandler,
  vault?: DocumentVault) {
  const applications = "/applications/:tenantId";
  router.get(`${applications}/documents`, requirePermission("platform.clients.read"), async (req, res) => {
    validate(empty, req.query);
    const tenant = tenantId(req);
    res.json({ data: await listDocuments(scope.db, tenant) });
  });
  router.get(`${applications}/documents/:documentId/download`, requirePermission("platform.clients.read"), async (req, res) => {
    validate(empty, req.query);
    const tenant = tenantId(req);
    const current = actor(res);
    const file = await scope.db.$transaction(async (db) => {
      const admin = await authorizePlatformWrite(db, scope, current, "platform.clients.read");
      const result = await readDocument(db, tenant, documentId(req), vault);
      await auditDocumentDownload(db, { ...admin, role: admin.role }, tenant, documentId(req));
      return result;
    }, { isolationLevel: "RepeatableRead" });
    sendDocument(res, file);
  });
}
