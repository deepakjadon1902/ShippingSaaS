import { Readable } from "node:stream";
import ExcelJS from "exceljs";
import { templateWorkbook } from "../src/modules/orders/workbook.js";

const book = new ExcelJS.Workbook();
await book.xlsx.read(Readable.from([await templateWorkbook()]));
const sheet = book.getWorksheet("Orders");
if (!sheet) throw new Error("The workbook template is missing its Orders worksheet.");
const row = ["EXCEL-GOOD", null, "Workbook Example", null, "+919876543210", null, null,
  "42 Local Fixture Street", null, null, "Pune", "Maharashtra", "411001", "IN", null, "PREPAID", 20, 0, null, null,
  1.1, 20, 15, 10, 1, null, "Padded envelope", "EXAMPLE", 2, 50];
sheet.addRow(row);
sheet.addRow(row.map((value, index) => index === 0 ? "EXCEL-BAD" : index === 12 ? "123" : value));
book.getWorksheet("Additional Items")?.addRow(["EXCEL-GOOD", "Additional item", "EXTRA", 1, 5]);
process.stdout.write(Buffer.from(await book.xlsx.writeBuffer()).toString("base64"));
