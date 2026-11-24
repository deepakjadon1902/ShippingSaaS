import type { PrismaClient } from "../src/generated/prisma/client.js";

export const orderFixture = (merchantNumber: string) => ({ merchantNumber, customerName: "Local Example Recipient", customerPhone: "+919876543210",
  address1: "42 Local Fixture Street", city: "Pune", region: "Maharashtra", postalCode: "411001", paymentMode: "PREPAID",
  weightKg: "1.250", lengthCm: "20.5", widthCm: "16", heightCm: "10", shipping: "20.01", discount: "2.20", tax: "1.01",
  items: [{ productName: "Example carton", quantity: 2, unitPrice: "100.25" }, { productName: "Packing material", quantity: 1, unitPrice: "10.05" }],
});

export async function cleanupOrders(db: PrismaClient, ids: string[]) {
  const tenantId = { in: ids };
  const rows = await db.orderImport.findMany({ where: { tenantId }, take: 100, select: { id: true } });
  await db.billingJob.deleteMany({ where: { kind: "ORDER_IMPORT", subjectId: { in: rows.map((row) => row.id) } } });
  await db.orderImportRow.deleteMany({ where: { tenantId } });
  await db.orderImport.deleteMany({ where: { tenantId } });
  await db.orderCommand.deleteMany({ where: { tenantId } });
  await db.orderEvent.deleteMany({ where: { tenantId } });
  await db.orderItem.deleteMany({ where: { tenantId } });
  await db.order.deleteMany({ where: { tenantId } });
}
