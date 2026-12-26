import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import yauzl, { type Entry, type ZipFile } from "yauzl";
import { z } from "zod";
import type { Prisma, PrismaClient } from "../../generated/prisma/client.js";
import { ApiError } from "../../middleware/errors.js";
import { auditPlatform } from "../onboarding/history.js";
import { auditTenant, type TenantActor } from "../tenancy/scope.js";
import type { AdminActor } from "../onboarding/history.js";
import { DocumentVault, maxDocumentBytes } from "./storage.js";

export const documentCategory = z.enum(["AADHAAR", "BUSINESS_PAN", "CIN", "GST_CERTIFICATE", "BUSINESS_REGISTRATION", "OTHER"]);
export type DocumentCategory = z.infer<typeof documentCategory>;
export const documentQuery = z.strictObject({
  category: documentCategory,
  filename: z.string().trim().min(5).max(255),
});

const documentSelect = {
  id: true, category: true, originalFilename: true, extension: true, mimeType: true,
  byteSize: true, sha256: true, createdAt: true, updatedAt: true,
  uploader: { select: { id: true, name: true, email: true } },
} satisfies Prisma.TenantDocumentSelect;

export type DocumentView = Prisma.TenantDocumentGetPayload<{ select: typeof documentSelect }>;

function invalidDocument() {
  return new ApiError(422, "INVALID_LEGAL_DOCUMENT", "Upload an authentic PDF, DOC, or DOCX business document.");
}

function zipOf(buffer: Buffer) {
  return new Promise<ZipFile>((resolve, reject) => yauzl.fromBuffer(buffer,
    { autoClose: false, lazyEntries: true, validateEntrySizes: true, strictFileNames: true },
    (error, zip) => error || !zip ? reject(error ?? invalidDocument()) : resolve(zip)));
}

async function inspectDocx(buffer: Buffer) {
  if (buffer.length < 4 || buffer.readUInt32LE(0) !== 0x04034b50) throw invalidDocument();
  let zip: ZipFile | undefined;
  try {
    zip = await zipOf(buffer);
    if (zip.entryCount < 3 || zip.entryCount > 2_000) throw invalidDocument();
    const names = new Set<string>();
    let expanded = 0;
    for (let index = 0; index < zip.entryCount; index++) {
      const pending = once(zip, "entry");
      zip.readEntry();
      const [entry] = await pending as [Entry];
      if (entry.fileName.includes("..") || entry.fileName.startsWith("/") || names.has(entry.fileName)) throw invalidDocument();
      names.add(entry.fileName);
      expanded += entry.uncompressedSize;
      if (expanded > 50 * 1024 * 1024) throw invalidDocument();
    }
    if (!names.has("[Content_Types].xml") || !names.has("word/document.xml")) throw invalidDocument();
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw invalidDocument();
  } finally {
    zip?.close();
  }
}

export async function validateDocumentBytes(bytes: Buffer, filename: string, mimeType: string) {
  if (!bytes.length || bytes.length > maxDocumentBytes) throw new ApiError(413, "DOCUMENT_SIZE_LIMIT", "Each document must be smaller than 10 MB.");
  const extension = filename.toLowerCase().split(".").at(-1);
  if (!extension || !["pdf", "doc", "docx"].includes(extension)) throw invalidDocument();
  const expectedMime = extension === "pdf" ? "application/pdf" : extension === "doc" ? "application/msword" :
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  if (mimeType.toLowerCase().split(";")[0] !== expectedMime) throw invalidDocument();
  if (extension === "pdf" && !bytes.subarray(0, 5).equals(Buffer.from("%PDF-"))) throw invalidDocument();
  if (extension === "doc" && !bytes.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))) throw invalidDocument();
  if (extension === "docx") await inspectDocx(bytes);
  return extension;
}

function cleanFilename(value: string) {
  const raw = value.split(/[\\/]/).at(-1) ?? "";
  const filename = [...raw].map((character) => {
    const code = character.charCodeAt(0);
    return code < 32 || code === 127 ? "_" : character;
  }).join("").trim();
  if (!filename || filename.length > 255 || filename === "." || filename === "..") throw invalidDocument();
  return filename;
}

export function documentView(row: DocumentView) {
  return row;
}

export async function listDocuments(db: Prisma.TransactionClient | PrismaClient, tenantId: string) {
  return db.tenantDocument.findMany({ where: { tenantId }, select: documentSelect,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 100 });
}

export async function saveDocument(db: Prisma.TransactionClient, actor: TenantActor, tenantId: string,
  input: z.infer<typeof documentQuery>, bytes: Buffer, mimeType: string, vault?: DocumentVault) {
  if (!vault) throw new ApiError(503, "DOCUMENT_STORAGE_UNAVAILABLE", "Private legal document storage is not configured.");
  const filename = cleanFilename(input.filename);
  const extension = await validateDocumentBytes(bytes, filename, mimeType);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const existing = await db.tenantDocument.findUnique({ where: { tenantId_sha256: { tenantId, sha256 } }, select: { id: true } });
  if (existing) throw new ApiError(409, "DOCUMENT_ALREADY_UPLOADED", "This document has already been uploaded.");
  const id = randomUUID();
  const sealed = vault.seal({ tenantId, documentId: id }, bytes);
  const row = await db.tenantDocument.create({ data: {
    id, tenantId, uploadedBy: actor.userId, category: input.category, originalFilename: filename,
    extension, mimeType: mimeType.split(";")[0] ?? mimeType, byteSize: bytes.length, sha256,
    keyId: sealed.keyId, ciphertext: sealed.ciphertext,
  }, select: documentSelect });
  await auditTenant(db, actor, tenantId, "TENANT_DOCUMENT_UPLOADED", { documentId: id, category: input.category, byteSize: bytes.length });
  return documentView(row);
}

export async function readDocument(db: Prisma.TransactionClient | PrismaClient, tenantId: string, documentId: string, vault?: DocumentVault) {
  if (!vault) throw new ApiError(503, "DOCUMENT_STORAGE_UNAVAILABLE", "Private legal document storage is not configured.");
  const row = await db.tenantDocument.findFirst({ where: { id: documentId, tenantId }, select: {
    originalFilename: true, mimeType: true, byteSize: true, keyId: true, ciphertext: true,
  } });
  if (!row) throw new ApiError(404, "DOCUMENT_NOT_FOUND", "The requested document was not found.");
  const bytes = vault.open({ tenantId, documentId, keyId: row.keyId, ciphertext: row.ciphertext });
  if (bytes.length !== row.byteSize) throw new ApiError(503, "DOCUMENT_STORAGE_FAILURE", "The document could not be opened.");
  return { ...row, bytes };
}

export async function auditDocumentDownload(db: Prisma.TransactionClient, actor: TenantActor | AdminActor, tenantId: string, documentId: string) {
  await auditTenant(db, actor, tenantId, "TENANT_DOCUMENT_DOWNLOADED", { documentId });
  if ("role" in actor) await auditPlatform(db, actor, "TENANT_DOCUMENT_DOWNLOADED", { documentId }, tenantId);
}
