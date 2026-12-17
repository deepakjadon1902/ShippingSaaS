import { z } from "zod";
import { id } from "../tenancy/http.js";

const safeText = (max: number) => z.string().trim().max(max)
  .refine((value) => !/[\p{Cc}\p{Cf}]/u.test(value), "Remove control characters.");
export const merchantNumber = safeText(64).pipe(z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._/ -]{0,63}$/,
  "Use letters, numbers, spaces, dots, dashes, slashes or underscores."));
export const merchantKey = (value: string) => value.toUpperCase();
const optional = <T>(schema: z.ZodType<T>) => schema.nullish().transform((value) => value ?? null);
const text = (max: number) => safeText(max).pipe(z.string().min(1, "Enter a value."));
const phone = safeText(24).pipe(z.string().regex(/^\+?[0-9(). -]+$/)).transform((value) => value.replace(/[(). -]/g, ""))
  .pipe(z.string().regex(/^\+?[1-9][0-9]{7,14}$/, "Enter 8 to 15 phone digits, with an optional leading +."));
const money = z.string().regex(/^(?:0|[1-9]\d{0,9})(?:\.\d{1,2})?$/, "Enter a nonnegative amount with up to two decimal places.");
const weight = z.string().regex(/^\d{1,4}(?:\.\d{1,3})?$/).refine((value) => Number(value) > 0 && Number(value) <= 1000,
  "Enter a positive weight up to 1000 kg.");
const dimension = z.string().regex(/^\d{1,4}(?:\.\d{1,2})?$/).refine((value) => Number(value) > 0 && Number(value) <= 500,
  "Enter a positive dimension up to 500 cm.");

export const minor = (amount: string) => {
  const [whole = "0", fractions = ""] = amount.split(".");
  return BigInt(whole) * 100n + BigInt(fractions.padEnd(2, "0"));
};
export const decimal = (amount: bigint) => `${amount / 100n}.${String(amount % 100n).padStart(2, "0")}`;

export const itemInput = z.strictObject({ productName: text(160), sku: optional(text(80)), quantity: z.number().int().min(1).max(100_000),
  unitPrice: money, hsn: optional(z.string().regex(/^(?:\d{4}|\d{6}|\d{8})$/, "Enter a 4, 6 or 8 digit HSN.")), metadata: optional(text(250)) });

export const orderInput = z.strictObject({
  merchantNumber, externalReference: optional(text(100)), customerName: text(100), customerEmail: optional(safeText(254).pipe(z.email())),
  customerPhone: phone, recipientName: optional(text(100)), recipientPhone: optional(phone), address1: text(200), address2: optional(text(200)),
  landmark: optional(text(100)), city: text(100), region: text(100), postalCode: safeText(12).pipe(z.string().regex(/^[A-Za-z0-9][A-Za-z0-9 -]{1,11}$/)),
  country: z.string().trim().toUpperCase().pipe(z.string().regex(/^[A-Z]{2}$/, "Use a two-letter country code.")).default("IN"),
  addressNotes: optional(text(300)), items: z.array(itemInput).min(1, "Add an item.").max(50),
  paymentMode: z.enum(["PREPAID", "COD"]), shipping: money.default("0"), discount: money.default("0"), tax: optional(money), codAmount: optional(money),
  weightKg: optional(weight), lengthCm: optional(dimension), widthCm: optional(dimension), heightCm: optional(dimension),
  packageCount: z.number().int().min(1).max(100).default(1), handlingNotes: optional(text(300)),
}).superRefine((input, ctx) => {
  const add = (field: string, message: string) => ctx.addIssue({ code: "custom", path: [field], message });
  if (input.country === "IN" && !/^[1-9]\d{5}$/.test(input.postalCode)) add("postalCode", "Enter a six-digit Indian PIN code.");
  const fields = [input.lengthCm, input.widthCm, input.heightCm];
  if (fields.some(Boolean) && !fields.every(Boolean)) add("lengthCm", "Enter all three dimensions together.");
  // Sibling field validation may already have identified an invalid numeric format.
  if (input.items.some((item) => !money.safeParse(item.unitPrice).success || !Number.isSafeInteger(item.quantity) || item.quantity < 1) ||
    [input.shipping, input.discount, input.tax, input.codAmount].some((value) => value !== null && !money.safeParse(value).success)) return;
  const subtotal = input.items.reduce((total, item) => total + minor(item.unitPrice) * BigInt(item.quantity), 0n);
  const total = subtotal + minor(input.shipping) + minor(input.tax ?? "0") - minor(input.discount);
  if (total < 0n) add("discount", "Discount cannot exceed the order amount before discount.");
  if (subtotal > 999_999_999_999n || total > 999_999_999_999n) add("items", "The total exceeds the supported order value.");
  if (input.paymentMode === "PREPAID" && input.codAmount !== null) add("codAmount", "Leave COD amount blank for prepaid orders.");
  if (input.paymentMode === "COD" && (!input.codAmount || minor(input.codAmount) <= 0n || minor(input.codAmount) > total)) {
    add("codAmount", "Enter a positive COD amount that does not exceed the order total.");
  }
});

export type OrderInput = z.infer<typeof orderInput>;
export const filters = z.strictObject({ q: safeText(100).optional(), state: z.enum(["DRAFT", "CONFIRMED", "READY_TO_SHIP", "CANCELLED"]).optional(),
  paymentMode: z.enum(["PREPAID", "COD"]).optional(), from: z.iso.date().optional(), to: z.iso.date().optional(),
  zone: z.enum(["UTC", "Asia/Kolkata"]).optional(), awaitingShipment: z.literal("true").optional(),
}).refine((value) => !value.from || !value.to || value.from <= value.to, { path: ["to"], message: "End date must be on or after the start date." });
export const revision = z.number().int().min(1).max(2_000_000_000);
export const transitionInput = z.discriminatedUnion("to", [
  z.strictObject({ to: z.literal("CONFIRMED") }), z.strictObject({ to: z.literal("READY_TO_SHIP") }),
  z.strictObject({ to: z.literal("CANCELLED"), reason: text(300).pipe(z.string().min(3)) }),
]);
export const bulkInput = z.strictObject({ change: transitionInput, orders: z.array(z.strictObject({ id, revision })).min(1).max(25)
  .refine((rows) => new Set(rows.map((row) => row.id)).size === rows.length, "Select each order once.") });
