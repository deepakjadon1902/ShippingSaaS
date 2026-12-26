import { strict as assert } from "node:assert";
import { test } from "node:test";
import { zipSync } from "fflate";
import { validateDocumentBytes } from "../src/modules/documents/service.js";
import { DocumentVault } from "../src/modules/documents/storage.js";

test("legal document validation checks signatures and accepts a real DOCX package", async () => {
  assert.equal(await validateDocumentBytes(Buffer.from("%PDF-1.7\nbody"), "pan.pdf", "application/pdf"), "pdf");
  assert.equal(await validateDocumentBytes(Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(32)]),
    "registration.doc", "application/msword"), "doc");
  const docx = Buffer.from(zipSync({ "[Content_Types].xml": Buffer.from("<Types/>") , "word/document.xml": Buffer.from("<document/>") , "_rels/.rels": Buffer.from("<Relationships/>") }));
  assert.equal(await validateDocumentBytes(docx, "gst.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"), "docx");
  await assert.rejects(() => validateDocumentBytes(Buffer.from("%PDF-1.7"), "gst.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"));
});

test("document vault binds ciphertext to tenant and document identity", () => {
  const vault = new DocumentVault({ id: "docs-v1", key: Buffer.alloc(32, 7) });
  const sealed = vault.seal({ tenantId: "tenant-a", documentId: "document-a" }, Buffer.from("private legal bytes"));
  assert.deepEqual(vault.open(sealed), Buffer.from("private legal bytes"));
  assert.throws(() => vault.open({ ...sealed, tenantId: "tenant-b" }));
});
