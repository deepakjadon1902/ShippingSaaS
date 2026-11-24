import ExcelJS, { type Row, type Worksheet } from "exceljs";
import { Readable } from "node:stream";
import { z } from "zod";
import { ApiError } from "../../middleware/errors.js";
import { merchantKey, merchantNumber, orderInput, type OrderInput } from "./validation.js";
import { inspectWorkbook, invalidWorkbook, maxColumns, type ImportLimits } from "./workbook-safety.js";

type Column = { field: string; title: string; required?: boolean; aliases?: readonly string[]; numeric?: boolean };
const merchant: Column = { field: "merchantNumber", title: "Merchant order number", required: true, aliases: ["order number", "order no", "merchant order id", "order id"] };
const itemColumns: Column[] = [
  { field: "productName", title: "Product name", required: true, aliases: ["product", "item name"] },
  { field: "sku", title: "SKU" }, { field: "quantity", title: "Quantity", required: true, numeric: true, aliases: ["qty"] },
  { field: "unitPrice", title: "Unit price", required: true, aliases: ["price", "item price"], numeric: true },
  { field: "hsn", title: "HSN" }, { field: "metadata", title: "Item metadata" },
];
export const orderColumns: Column[] = [merchant,
  { field: "externalReference", title: "External reference" }, { field: "customerName", title: "Customer name", required: true, aliases: ["customer"] },
  { field: "customerEmail", title: "Customer email", aliases: ["email"] },
  { field: "customerPhone", title: "Customer phone", required: true, aliases: ["phone", "mobile"] },
  { field: "recipientName", title: "Recipient name" }, { field: "recipientPhone", title: "Recipient phone" },
  { field: "address1", title: "Address line 1", required: true, aliases: ["address", "address 1"] },
  { field: "address2", title: "Address line 2", aliases: ["address 2"] }, { field: "landmark", title: "Landmark" },
  { field: "city", title: "City", required: true }, { field: "region", title: "State", required: true, aliases: ["region", "province"] },
  { field: "postalCode", title: "Postal code", required: true, aliases: ["pin", "pincode", "pin code", "zip"] },
  { field: "country", title: "Country" }, { field: "addressNotes", title: "Address notes" },
  { field: "paymentMode", title: "Payment mode", required: true, aliases: ["payment type"] },
  { field: "shipping", title: "Shipping charges", numeric: true }, { field: "discount", title: "Discount", numeric: true },
  { field: "tax", title: "Tax amount", numeric: true }, { field: "codAmount", title: "COD amount", numeric: true },
  { field: "weightKg", title: "Weight (kg)", numeric: true }, { field: "lengthCm", title: "Length (cm)", numeric: true },
  { field: "widthCm", title: "Width (cm)", numeric: true }, { field: "heightCm", title: "Height (cm)", numeric: true },
  { field: "packageCount", title: "Package count", numeric: true }, { field: "handlingNotes", title: "Handling notes" }, ...itemColumns,
];
const extraColumns = [merchant, ...itemColumns];
const simpleName = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");
export const supportedMapping = z.partialRecord(z.enum(orderColumns.map((column) => column.field)), z.number().int().min(1).max(maxColumns));
export type Mapping = z.infer<typeof supportedMapping>;
export interface RowIssue { field: string; message: string }
export interface Candidate { row: number; merchantNumber: string | null; issues: RowIssue[]; payload?: OrderInput }
const extraRowOffset = 10_000;
export const rowLocation = (row: number) => row > extraRowOffset ? { sheet: "Additional Items", row: row - extraRowOffset } : { sheet: "Orders", row };

function columnMap(sheet: Worksheet, columns: Column[], explicit: Mapping) {
  const byName = new Map<string, number[]>();
  sheet.getRow(1).eachCell((cell, index) => {
    if (typeof cell.value !== "string") throw invalidWorkbook();
    const key = simpleName(cell.value);
    if (key) byName.set(key, [...(byName.get(key) ?? []), index]);
  });
  const used = new Set<number>();
  const result = new Map<string, number>();
  const missing: string[] = [];
  for (const column of columns) {
    const matches = new Set([column.field, column.title, ...(column.aliases ?? [])]
      .flatMap((name) => byName.get(simpleName(name)) ?? []));
    if (explicit[column.field] === undefined && matches.size > 1) {
      throw new ApiError(422, "WORKBOOK_MAPPING_INVALID", `More than one column matches ${column.title}. Select its column number.`);
    }
    const index = explicit[column.field] ?? [...matches][0];
    if (index === undefined) { if (column.required) missing.push(column.title); continue; }
    if (used.has(index) || !sheet.getRow(1).getCell(index).value) throw new ApiError(422, "WORKBOOK_MAPPING_INVALID", "Map each field to a different labeled column.");
    used.add(index);
    result.set(column.field, index);
  }
  if (missing.length) throw new ApiError(422, "WORKBOOK_HEADERS_MISSING", `Missing headers in ${sheet.name === "Additional Items" ? "Additional Items" : "Orders"}. ${missing.join(", ")}.`);
  return result;
}

function rowValues(row: Row, mapping: Map<string, number>) {
  const values: Record<string, unknown> = {};
  const issues: RowIssue[] = [];
  for (const [field, index] of mapping) {
    const value = row.getCell(index).value;
    if (value === null || value === undefined || value === "") continue;
    if (typeof value === "string" && value.length <= 512) {
      if (value.trim()) values[field] = value.trim();
    } else if (typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER) {
      values[field] = String(value);
    } else issues.push({ field, message: "Use a plain text or numeric value. Formula, date, rich text and linked cells are unsupported." });
  }
  return { values, issues };
}

function itemsFrom(values: Record<string, unknown>) {
  const item: Record<string, unknown> = {};
  for (const { field } of itemColumns) {
    if (values[field] !== undefined) item[field] = values[field];
    delete values[field];
  }
  if (typeof item.quantity === "string" && /^\d{1,6}$/.test(item.quantity)) item.quantity = Number(item.quantity);
  return item;
}

export async function candidatesFrom(buffer: Buffer, limits: ImportLimits, explicit: Mapping) {
  if (buffer.length > limits.bytes) throw new ApiError(413, "PAYLOAD_TOO_LARGE", "The workbook file exceeds the configured upload limit.");
  await inspectWorkbook(buffer, Math.max(limits.rows, 12));
  const workbook = new ExcelJS.Workbook();
  try { await workbook.xlsx.read(Readable.from([buffer]), { ignoreNodes: ["cols", "mergeCells", "dataValidations", "conditionalFormatting",
    "hyperlinks", "autoFilter", "extLst", "drawing", "rowBreaks", "colBreaks", "sheetProtection", "definedNames"] }); } catch { throw invalidWorkbook(); }
  const extraSheet = workbook.getWorksheet("Additional Items");
  const sheets = workbook.worksheets.filter((sheet) => sheet.name !== "Guide" && sheet.name !== "Additional Items");
  if (sheets.length !== 1 || sheets[0]?.state !== "visible" || (extraSheet && extraSheet.state !== "visible")) throw invalidWorkbook();
  const sheet = sheets[0];
  const mapping = columnMap(sheet, orderColumns, explicit);
  const orderRows: { row: number; values: Record<string, unknown>; issues: RowIssue[]; items: Record<string, unknown>[] }[] = [];
  const extraRows: Candidate[] = [];
  const indexed = new Map<string, typeof orderRows[number]>();
  let count = 0;
  function bounded() {
    if (++count > limits.rows) throw new ApiError(413, "WORKBOOK_LIMIT_EXCEEDED", "The workbook has more data rows than the configured limit.");
  }
  sheet.eachRow((row, index) => {
    if (index === 1) return;
    bounded();
    const { values, issues } = rowValues(row, mapping);
    if (typeof values.packageCount === "string" && /^\d{1,3}$/.test(values.packageCount)) values.packageCount = Number(values.packageCount);
    if (typeof values.paymentMode === "string") values.paymentMode = values.paymentMode.toUpperCase();
    const candidate = { row: index, values, issues, items: [itemsFrom(values)] };
    orderRows.push(candidate);
    const number = merchantNumber.safeParse(values.merchantNumber);
    if (number.success) indexed.set(merchantKey(number.data), candidate);
  });
  if (extraSheet && extraSheet.rowCount > 1) {
    const mapping = columnMap(extraSheet, extraColumns, {});
    extraSheet.eachRow((row, index) => {
      if (index === 1) return;
      bounded();
      const { values, issues } = rowValues(row, mapping);
      const number = merchantNumber.safeParse(values.merchantNumber);
      const order = number.success ? indexed.get(merchantKey(number.data)) : undefined;
      if (!order) {
        extraRows.push({ row: extraRowOffset + index, merchantNumber: number.data ?? null, issues: [
          ...issues, { field: "merchantNumber", message: "Match a merchant order number on the Orders sheet." },
        ] });
        return;
      }
      order.items.push(itemsFrom(values));
      order.issues.push(...issues.map((issue) => ({ field: `Additional Items row ${index} · ${issue.field}`, message: issue.message })));
    });
  }
  if (!orderRows.length && !extraRows.length) throw new ApiError(422, "WORKBOOK_EMPTY", "Add at least one order row to the workbook.");
  const candidates = [...orderRows.map(({ row, values, issues, items }): Candidate => {
    const number = merchantNumber.safeParse(values.merchantNumber);
    const parsed = orderInput.safeParse({ ...values, items });
    if (!parsed.success) for (const issue of parsed.error.issues.slice(0, 16)) issues.push({ field: issue.path.join(".") || "order", message: issue.message });
    return { row, merchantNumber: number.data ?? null, issues: issues.slice(0, 16), payload: !issues.length && parsed.success ? parsed.data : undefined };
  }), ...extraRows];
  return { candidates, rowCount: count };
}

function sheetWithHeaders(book: ExcelJS.Workbook, name: string, columns: { title: string; width?: number; text?: boolean }[]) {
  const sheet = book.addWorksheet(name, { views: [{ state: "frozen", ySplit: 1 }] });
  sheet.columns = columns.map((column) => ({ header: column.title, width: column.width ?? Math.max(18, column.title.length + 4),
    ...(column.text && { style: { numFmt: "@" } }) }));
  const header = sheet.getRow(1);
  header.height = 27;
  header.alignment = { vertical: "middle", wrapText: true };
  header.font = { bold: true, color: { argb: "FFFFFFFF" } };
  header.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF17483C" } };
  return sheet;
}

export async function templateWorkbook() {
  const book = new ExcelJS.Workbook();
  const columns = (source: Column[]) => source.map(({ title, numeric }) => ({ title, text: !numeric }));
  sheetWithHeaders(book, "Orders", columns(orderColumns));
  sheetWithHeaders(book, "Additional Items", columns(extraColumns));
  const guide = sheetWithHeaders(book, "Guide", [{ title: "How to prepare your order workbook", width: 96 }]);
  guide.addRows([
    ["Use one row per order on Orders. Include the first item on the same row."],
    ["For each extra item, add a row on Additional Items with the matching merchant order number."],
    ["Required columns use the listed headers. Existing workbooks can map labeled columns by number."],
    [orderColumns.filter((field) => field.required).map((field) => field.title).join(", ") + "."],
    ["Enter PREPAID or COD. Use INR amounts, kilograms and centimetres."],
    ["Keep phone numbers, postal codes, HSN and merchant references as text. Use plain values in every field."],
    ["Preview the upload, correct rejected rows in the workbook, then confirm the valid order rows."],
  ]);
  guide.getRow(5).height = 36;
  guide.getColumn(1).alignment = { wrapText: true, vertical: "middle" };
  return Buffer.from(await book.xlsx.writeBuffer());
}

export async function reportWorkbook(name: string, titles: string[], rows: (string | number)[][]) {
  const book = new ExcelJS.Workbook();
  const sheet = sheetWithHeaders(book, name, titles.map((title) => ({ title, width: title === "Errors" ? 60 : undefined })));
  // Strings remain XLSX text values, including formula-like text. Only objects can write a formula.
  sheet.addRows(rows);
  return Buffer.from(await book.xlsx.writeBuffer());
}
