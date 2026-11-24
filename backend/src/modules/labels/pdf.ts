import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import "regenerator-runtime/runtime.js";
import fontkit from "@pdf-lib/fontkit";
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFStream, rgb, type PDFFont } from "pdf-lib";
import QRCode from "qrcode";
import { ApiError } from "../../middleware/errors.js";
import { maxLabelBytes } from "./storage.js";

const mm = (value: number) => value * 72 / 25.4;
export const labelSizes = { A4: [mm(210), mm(297)], THERMAL_4X6: [288, 432], THERMAL_100X150: [mm(100), mm(150)] } as const;
export type MerchantFormat = keyof typeof labelSizes;
export type MerchantData = {
  merchant: string; contact?: string | null; recipient: string; address: string[]; phone?: string;
  shipmentId: string; order: string; awb: string; weight: string; payment: string; items?: { productName: string; quantity: number }[];
};
const artworkError = () => new ApiError(422, "LABEL_CONTENT_TOO_LONG", "This shipment's details do not fit the selected printable area.");
const requireFile = createRequire(import.meta.url);
const file = (subset: string) => requireFile.resolve(`@fontsource/noto-sans-devanagari/files/noto-sans-devanagari-${subset}-400-normal.woff`);
let fontData: Promise<Buffer[]> | undefined;
const glyphError = () => new ApiError(422, "LABEL_UNSUPPORTED_TEXT", "The address or merchant details contain text unsupported by the label fonts.");
const cleaned = (value: string) => value.normalize("NFC").replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim();

export async function merchantPdf(format: MerchantFormat, source: MerchantData, accent: "SLATE" | "TEAL") {
  const doc = await PDFDocument.create({ updateMetadata: false });
  doc.setTitle("Merchant-branded shipping label");
  doc.registerFontkit(fontkit);
  fontData ??= Promise.all([readFile(file("latin")), readFile(file("latin-ext")), readFile(file("devanagari"))]);
  const fonts = await Promise.all((await fontData).map((bytes) => doc.embedFont(bytes, { subset: true })));
  const ranges = fonts.map((font) => new Set(font.getCharacterSet()));
  const [width, height] = labelSizes[format];
  const page = doc.addPage([width, height]);
  const a4 = format === "A4";
  const panelWidth = a4 ? 396 : width - 20;
  const panelHeight = a4 ? 510 : height - 20;
  const x = (width - panelWidth) / 2;
  const y = (height - panelHeight) / 2;
  const left = x + 13;
  const contentWidth = panelWidth - 26;
  const textColor = rgb(0.09, 0.14, 0.17);
  const ink = accent === "TEAL" ? rgb(0.01, 0.29, 0.28) : rgb(0.17, 0.22, 0.29);
  const line = rgb(0.52, 0.57, 0.61);
  page.drawRectangle({ x, y, width: panelWidth, height: panelHeight, borderColor: line, borderWidth: 0.75 });
  page.drawRectangle({ x, y: y + panelHeight - 4, width: panelWidth, height: 4, color: ink });
  let cursor = y + panelHeight - 18;
  const qrSize = 69;
  const footerTop = y + qrSize + 24;
  const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

  function runs(value: string) {
    const result: { text: string; font: PDFFont }[] = [];
    for (const { segment } of segmenter.segment(value)) {
      const index = ranges.findIndex((characters) => [...segment].every((character) => characters.has(character.codePointAt(0)!)));
      const font = fonts[index];
      if (!font) throw glyphError();
      const previous = result.at(-1);
      if (previous?.font === font) previous.text += segment;
      else result.push({ text: segment, font });
    }
    return result;
  }
  const measure = (value: string, size: number) => runs(value).reduce((total, run) => total + run.font.widthOfTextAtSize(run.text, size), 0);

  function layout(value: string, size: number, available: number) {
    const lines: string[] = [];
    let row = "";
    for (const word of cleaned(value).split(" ").filter(Boolean)) {
      const candidate = row ? `${row} ${word}` : word;
      if (measure(candidate, size) <= available) { row = candidate; continue; }
      if (row) lines.push(row);
      row = "";
      for (const { segment } of segmenter.segment(word)) {
        if (row && measure(row + segment, size) > available) { lines.push(row); row = ""; }
        row += segment;
      }
    }
    if (row) lines.push(row);
    return lines;
  }

  function paint(value: string, originX: number, baseline: number, size: number, color = textColor) {
    for (const run of runs(value)) {
      page.drawText(run.text, { x: originX, y: baseline, size, font: run.font, color });
      originX += run.font.widthOfTextAtSize(run.text, size);
    }
  }

  function add(value: string, size: number, after = 0, color = textColor) {
    const lines = layout(value, size, contentWidth);
    if (cursor - lines.length * (size + 3) - after < footerTop) throw artworkError();
    for (const line of lines) {
      cursor -= size;
      paint(line, left, cursor, size, color);
      cursor -= 3;
    }
    cursor -= after;
  }

  add("MERCHANT-BRANDED SHIPPING LABEL", 8, 3, ink);
  add(source.merchant, a4 ? 17 : 15, 4, ink);
  if (source.contact) add(source.contact, 8, 4);
  add("SHIP TO", 8, 2, ink);
  add(source.recipient, a4 ? 13 : 11, 2);
  for (const address of source.address) add(address, a4 ? 11 : 9.5);
  if (source.phone) add(`Phone ${source.phone}`, 9);
  cursor -= 6;
  add(`${source.payment}  |  ${source.weight} kg`, 10, 4, ink);
  add(`Order ${source.order}`, 9);
  add(`Courier AWB ${source.awb}`, 9, 3);
  if (source.items?.length) {
    const total = source.items.reduce((sum, item) => sum + item.quantity, 0);
    add(`Quantity ${total}`, 8);
    for (const item of source.items.slice(0, 2)) {
      const value = `${item.quantity} x ${item.productName}`;
      if (cursor - layout(value, 8, contentWidth).length * 11 < footerTop) break;
      add(value, 8);
    }
  }

  page.drawLine({ start: { x: left, y: footerTop }, end: { x: left + contentWidth, y: footerTop }, color: line, thickness: 0.5 });
  const qr = QRCode.create(`brajmart-shipment:${source.shipmentId}`, { errorCorrectionLevel: "M" }).modules;
  const unit = qrSize / (qr.size + 8);
  for (let row = 0; row < qr.size; row++) for (let col = 0; col < qr.size; col++) {
    if (qr.get(row, col)) page.drawRectangle({ x: left + (col + 4) * unit,
      y: y + 11 + (qr.size + 3 - row) * unit, width: unit, height: unit, color: rgb(0, 0, 0) });
  }
  const noteX = left + qrSize + 8;
  paint("Internal shipment QR", noteX, y + 66, 8, ink);
  for (const [index, idLine] of layout(source.shipmentId, 7.5, contentWidth - qrSize - 8).entries()) {
    paint(idLine, noteX, y + 53 - index * 10, 7.5);
  }
  paint("Merchant document only", noteX, y + 28, 7.5);
  paint("Not an official courier label", noteX, y + 17, 7.5);
  return doc.save({ useObjectStreams: false, addDefaultPage: false });
}

const unsafeNames = new Set(["AA", "OpenAction", "JS", "JavaScript", "EmbeddedFiles", "EmbeddedFile", "Launch", "URI",
  "AcroForm", "XFA", "RichMedia", "SubmitForm", "GoToR", "GoToE", "FileAttachment", "Encrypt"]);

export async function validateLabelPdf(bytes: Uint8Array, format?: MerchantFormat) {
  const invalid = () => new ApiError(422, format ? "LABEL_PDF_INVALID" : "INVALID_PROVIDER_PDF", "The label document did not pass PDF validation.");
  if (!bytes.byteLength || bytes.byteLength > maxLabelBytes) throw new ApiError(422, "LABEL_SIZE", "The label exceeds the document size limit.");
  try {
    const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (!/^%PDF-(?:1\.[0-7]|2\.0)\r?\n/.test(buffer.subarray(0, 16).toString("ascii")) ||
      !/startxref\s+\d+\s+%%EOF\s*$/.test(buffer.subarray(-512).toString("ascii"))) throw invalid();
    const doc = await PDFDocument.load(bytes, { throwOnInvalidObject: true, updateMetadata: false });
    const seen = new Set<object>();
    const objects = doc.context.enumerateIndirectObjects();
    if (objects.length > 2000) throw invalid();
    function inspect(value: unknown, depth = 0) {
      if (!value || typeof value !== "object" || seen.has(value)) return;
      if (depth > 32 || seen.size > 20_000) throw invalid();
      seen.add(value);
      if (value instanceof PDFName && unsafeNames.has(value.decodeText())) throw invalid();
      if (value instanceof PDFDict) for (const [name, member] of value.entries()) {
        if (name.decodeText() === "A") throw invalid();
        if (name.decodeText() === "Annots") {
          const annotations = doc.context.lookupMaybe(member, PDFArray);
          if (!annotations || annotations.size() > 0) throw invalid();
        }
        inspect(name, depth + 1);
        inspect(member, depth + 1);
      }
      if (value instanceof PDFStream) inspect(value.dict, depth + 1);
      if (value instanceof PDFArray) for (const member of value.asArray()) inspect(member, depth + 1);
    }
    for (const [, value] of objects) inspect(value);
    const pages = doc.getPages();
    if (pages.length < 1 || pages.length > 8 || (format && pages.length !== 1)) throw invalid();
    for (const page of pages) {
      const boxes = [page.getMediaBox(), page.getCropBox()];
      const contents = page.node.Contents();
      const streams = contents instanceof PDFArray ? contents.asArray().map((value) => doc.context.lookup(value)) : [contents];
      if (!streams.length || streams.some((stream) => !(stream instanceof PDFStream) || stream.getContentsSize() === 0) ||
        boxes.some(({ width, height }) => !Number.isFinite(width) || !Number.isFinite(height) ||
        width < 72 || height < 72 || width > 1200 || height > 1200)) throw invalid();
      if (format && boxes.some(({ width, height }) =>
        Math.abs(width - labelSizes[format][0]) > 0.03 || Math.abs(height - labelSizes[format][1]) > 0.03)) throw invalid();
    }
    const sizes = pages.map((page) => {
      const size = page.getCropBox();
      return Math.abs(page.getRotation().angle) % 180 === 90 ? [size.height, size.width] : [size.width, size.height];
    });
    const [widthPt, heightPt] = sizes[0]!;
    const uniform = sizes.every(([width, height]) => width === widthPt && height === heightPt);
    return { pageCount: pages.length, widthPt: uniform ? widthPt! : null, heightPt: uniform ? heightPt! : null };
  } catch { throw invalid(); }
}
