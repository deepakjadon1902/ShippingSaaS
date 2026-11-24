import { once } from "node:events";
import yauzl, { type Entry, type ZipFile } from "yauzl";
import { SaxesParser } from "saxes";
import { z } from "zod";
import { ConfigurationError } from "../../config/env.js";
import { ApiError } from "../../middleware/errors.js";

export const xlsxType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
export const maxColumns = 64;
const expandedLimit = 12 * 1024 * 1024;
const entryLimit = 48;
const sheetPath = /^xl\/worksheets\/sheet[1-3]\.xml$/;
const allowedEntry = /^(?:\[Content_Types\]\.xml|_rels\/\.rels|docProps\/(?:app|core|custom)\.xml|xl\/(?:workbook\.xml|_rels\/workbook\.xml\.rels|styles\.xml|sharedStrings\.xml|theme\/theme\d+\.xml|calcChain\.xml))$/;

export function ordersEnv(source: NodeJS.ProcessEnv) {
  const config = z.object({ bytes: z.coerce.number().int().min(16_384).max(4_194_304).default(2_097_152),
    rows: z.coerce.number().int().min(1).max(1_000).default(250) }).safeParse({
    bytes: source.ORDER_IMPORT_MAX_BYTES || undefined, rows: source.ORDER_IMPORT_MAX_ROWS || undefined,
  });
  if (!config.success) throw new ConfigurationError("Invalid ORDER_IMPORT_MAX_BYTES or ORDER_IMPORT_MAX_ROWS.");
  return config.data;
}
export type ImportLimits = ReturnType<typeof ordersEnv>;
export const invalidWorkbook = () => new ApiError(422, "INVALID_WORKBOOK", "Upload a plain .xlsx workbook with supported worksheets and columns.");
const oversized = () => new ApiError(413, "WORKBOOK_LIMIT_EXCEEDED", "The workbook exceeds the worksheet, row or archive limits.");

function zipOf(buffer: Buffer) {
  return new Promise<ZipFile>((resolve, reject) => yauzl.fromBuffer(buffer,
    { autoClose: false, lazyEntries: true, validateEntrySizes: true, strictFileNames: true },
    (error, zip) => error || !zip ? reject(error ?? invalidWorkbook()) : resolve(zip)));
}

function streamOf(zip: ZipFile, entry: Entry) {
  return new Promise<NodeJS.ReadableStream>((resolve, reject) => zip.openReadStream(entry,
    (error, stream) => error || !stream ? reject(error ?? invalidWorkbook()) : resolve(stream)));
}

function columnIndex(reference: string) {
  const address = /^([A-Z]{1,3})([1-9]\d{0,6})$/.exec(reference);
  if (!address?.[1] || !address[2]) throw invalidWorkbook();
  let column = 0;
  for (const letter of address[1]) column = (column * 26) + letter.charCodeAt(0) - 64;
  return { column, row: Number(address[2]) };
}

async function inspectXml(zip: ZipFile, entry: Entry, rows: number) {
  const parser = new SaxesParser();
  const isSheet = sheetPath.test(entry.fileName);
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let rowCount = 0;
  let currentRow = 0;
  let cellCount = 0;
  const references = new Set<number>();
  let xmlDepth = 0;
  let total = 0;
  parser.on("doctype", () => { throw invalidWorkbook(); });
  parser.on("opentag", (tag) => {
    const name = tag.name.split(":").at(-1);
    const attrs = tag.attributes;
    xmlDepth++;
    if (xmlDepth > 80 || attrs.TargetMode?.toLowerCase() === "external") throw invalidWorkbook();
    if (!isSheet) return;
    if (name === "row") {
      if (++rowCount > rows + 1 || !/^[1-9]\d{0,6}$/.test(attrs.r ?? "") || Number(attrs.r) > rows + 1) throw oversized();
      if (Number(attrs.r) <= currentRow) throw invalidWorkbook();
      currentRow = Number(attrs.r);
      references.clear();
    }
    if (name === "c" || name === "dimension") {
      for (const cell of (attrs.r ?? attrs.ref ?? "").split(":")) {
        const coordinate = columnIndex(cell);
        if (coordinate.column > maxColumns || coordinate.row > rows + 1) throw oversized();
        if (name === "c") {
          if (coordinate.row !== currentRow || references.has(coordinate.column)) throw invalidWorkbook();
          references.add(coordinate.column);
          if (++cellCount > (rows + 1) * maxColumns) throw oversized();
        }
      }
    }
    if (name === "col" && (Number(attrs.min) > maxColumns || Number(attrs.max) > maxColumns)) throw oversized();
  });
  parser.on("closetag", () => { xmlDepth--; });
  const stream = await streamOf(zip, entry);
  for await (const data of stream) {
    const chunk = Buffer.isBuffer(data) ? data : Buffer.from(data);
    total += chunk.length;
    if (total > entry.uncompressedSize) throw oversized();
    parser.write(decoder.decode(chunk, { stream: true }));
  }
  parser.write(decoder.decode()).close();
}

export async function inspectWorkbook(buffer: Buffer, rows: number) {
  if (buffer.length < 4 || buffer.readUInt32LE(0) !== 0x04034b50) throw invalidWorkbook();
  let zip: ZipFile | undefined;
  try {
    zip = await zipOf(buffer);
    if (zip.entryCount < 4 || zip.entryCount > entryLimit) throw oversized();
    const seen = new Set<string>();
    let expanded = 0;
    for (let index = 0; index < zip.entryCount; index++) {
      const pending = once(zip, "entry");
      zip.readEntry();
      const [entry] = await pending as [Entry];
      const name = entry.fileName;
      if (name.endsWith("/") && entry.uncompressedSize === 0) continue;
      if (seen.has(name) || (!allowedEntry.test(name) && !sheetPath.test(name)) || (entry.generalPurposeBitFlag & 1)) throw invalidWorkbook();
      seen.add(name);
      expanded += entry.uncompressedSize;
      if (expanded > expandedLimit) throw oversized();
      await inspectXml(zip, entry, rows);
    }
    if (!seen.has("[Content_Types].xml") || !seen.has("xl/workbook.xml") || !seen.has("xl/worksheets/sheet1.xml")) throw invalidWorkbook();
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw invalidWorkbook();
  } finally {
    zip?.close();
  }
}
