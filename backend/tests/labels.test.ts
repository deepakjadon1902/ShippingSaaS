import { strict as assert } from "node:assert";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { test } from "node:test";
import { PDFDocument } from "pdf-lib";
import { labelSizes, merchantPdf, validateLabelPdf, type MerchantData, type MerchantFormat } from "../src/modules/labels/pdf.js";
import { publicLabelAddress, trustedLabelUrl } from "../src/modules/labels/provider.js";
import { labelVault, LabelVault, maxLabelBytes } from "../src/modules/labels/storage.js";

const reviewDirectory = "../.local/phase10-pdf-review";
const material: MerchantData = {
  merchant: "Braj Print Fixture", contact: "merchant@example.test", recipient: "Samira Kumar",
  address: ["18 West Market Road", "Building C, Floor 2", "Near the Metro station", "New Delhi, Delhi 110001"],
  shipmentId: "a9026ca2-b527-4b23-b2f1-a2b35a7ca66e", order: "PHASE10-PRINT-FIXTURE", awb: "LOCAL-FIXTURE-AWB",
  weight: "1.25", payment: "COD INR 245.50",
  items: [{ productName: "Cotton set", quantity: 2 }, { productName: "Travel pouch", quantity: 1 }],
};

test("merchant formats produce one printable page with precise physical dimensions", async () => {
  const fixtures = process.env.LABEL_PDF_REVIEW === "1";
  if (fixtures) await mkdir(reviewDirectory, { recursive: true });
  for (const format of Object.keys(labelSizes) as MerchantFormat[]) {
    const bytes = await merchantPdf(format, material, "TEAL");
    if (fixtures) await writeFile(`${reviewDirectory}/${format}.pdf`, bytes);
    const { pageCount, widthPt, heightPt } = await validateLabelPdf(bytes, format);
    assert.equal(pageCount, 1);
    assert.ok(widthPt && Math.abs(widthPt - labelSizes[format][0]) < 0.03);
    assert.ok(heightPt && Math.abs(heightPt - labelSizes[format][1]) < 0.03);
  }
  const multilingual = await merchantPdf("THERMAL_4X6", { ...material, merchant: "ब्रज पैकिंग", recipient: "सीमा कुमार",
    address: ["18 बाजार मार्ग", "नई दिल्ली, दिल्ली 110001"] }, "SLATE");
  assert.equal((await validateLabelPdf(multilingual, "THERMAL_4X6")).pageCount, 1);
  if (fixtures) await writeFile(`${reviewDirectory}/THERMAL_DEVANAGARI.pdf`, multilingual);
  await assert.rejects(merchantPdf("THERMAL_4X6", { ...material, address: ["West Market Road ".repeat(200)] }, "TEAL"),
    { code: "LABEL_CONTENT_TOO_LONG" });
});

test("labels reject oversized, malformed, empty and active documents", async () => {
  await assert.rejects(validateLabelPdf(Buffer.alloc(maxLabelBytes + 1)), { code: "LABEL_SIZE" });
  await assert.rejects(validateLabelPdf(Buffer.from("%PDF-1.7\ninvalid")), { code: "INVALID_PROVIDER_PDF" });
  const doc = await PDFDocument.create();
  const page = doc.addPage([288, 432]);
  await assert.rejects(validateLabelPdf(await doc.save()), { code: "INVALID_PROVIDER_PDF" });
  page.drawText("Controlled provider fixture");
  doc.addJavaScript("fixture", "void 0");
  await assert.rejects(validateLabelPdf(await doc.save()), { code: "INVALID_PROVIDER_PDF" });
});

test("private label envelopes bind their bytes to the originating tenant and label", () => {
  const key = randomBytes(32);
  const vault = new LabelVault({ id: "a", key });
  const asset = vault.seal({ tenantId: randomUUID(), labelId: randomUUID() }, Buffer.from("private label bytes"), "original.pdf");
  assert.equal(vault.open(asset).toString(), "private label bytes");
  assert.doesNotMatch(asset.ciphertext.toString(), /private label bytes|original.pdf/);
  assert.throws(() => vault.open({ ...asset, tenantId: randomUUID() }), { code: "LABEL_STORAGE_FAILURE" });
  assert.throws(() => vault.open({ ...asset, labelId: randomUUID() }), { code: "LABEL_STORAGE_FAILURE" });
  assert.equal(new LabelVault({ id: "b", key: randomBytes(32) }, { id: "a", key }).open(asset).toString(), "private label bytes");
  assert.equal(labelVault({}), undefined);
  assert.throws(() => labelVault({ LABEL_ENCRYPTION_KEY: key.toString("hex") }), /Invalid label storage/);
});

test("courier artifact URLs require exact trusted HTTPS hosts and public pinned destinations", () => {
  const hosts = ["files.courier.example"];
  assert.equal(trustedLabelUrl("https://files.courier.example/label.pdf?private=example", hosts).hostname, hosts[0]);
  for (const url of ["http://files.courier.example/label.pdf", "https://files.courier.example:4433/",
    "https://files.courier.example.invalid/label.pdf", "https://files.courier.example@external.example/label.pdf",
    "https://127.0.0.1/", "https://[::1]/", "file:///local/private"]) assert.throws(() => trustedLabelUrl(url, hosts), { code: "UNSAFE_PROVIDER_URL" });
  const forbiddenAddresses = ["0.0.0.0", "10.2.3.4", "100.80.80.80", "127.0.0.1", "169.254.169.254", "172.16.2.3", "192.168.1.1",
    "198.18.1.1", "203.0.113.1", "224.0.0.1", "::1", "::ffff:127.0.0.1"];
  assert.ok(forbiddenAddresses.every((address) => !publicLabelAddress(address)));
  assert.equal(publicLabelAddress("1.1.1.1"), true);
});
