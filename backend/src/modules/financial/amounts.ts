import type { Prisma } from "../../generated/prisma/client.js";
import { ApiError } from "../../middleware/errors.js";

const moneyPattern = /^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/;

export function parseMoney(value: string | { toString(): string }) {
  const source = value.toString().trim();
  if (!moneyPattern.test(source)) throw new ApiError(422, "INVALID_MONEY", "Enter a non-negative amount with at most two decimal places.");
  const [whole, fraction = ""] = source.split(".");
  const wholeValue = whole ?? "0";
  return BigInt(wholeValue) * 100n + BigInt(fraction.padEnd(2, "0"));
}

export function money(value: string | { toString(): string }) {
  return formatMinor(parseMoney(value));
}

export function signedMoney(value: string | { toString(): string }) {
  const source = value.toString().trim();
  if (!/^-?(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/.test(source)) {
    throw new ApiError(422, "INVALID_MONEY", "Enter an amount with at most two decimal places.");
  }
  const negative = source.startsWith("-");
  const absolute = negative ? source.slice(1) : source;
  const parsed = parseMoney(absolute);
  return formatMinor(negative ? -parsed : parsed);
}

export function formatMinor(value: bigint) {
  const negative = value < 0n;
  const absolute = negative ? -value : value;
  const whole = absolute / 100n;
  const fraction = (absolute % 100n).toString().padStart(2, "0");
  return `${negative ? "-" : ""}${whole.toString()}.${fraction}`;
}

export function decimal(value: bigint) {
  return value.toString();
}

export function sumMoney(values: readonly (string | { toString(): string })[]) {
  return values.reduce<bigint>((total, value) => total + parseMoney(value), 0n);
}

export function decimalJson(value: unknown) {
  if (value === null || value === undefined) return null;
  return money(String(value));
}

export function financialJson<T extends Record<string, unknown>>(row: T) {
  const output: Record<string, unknown> = { ...row };
  for (const key of ["expectedAmount", "collectedAmount", "reportedAmount", "receivedAmount", "deductionAmount", "discrepancyAmount", "grossAmount"]) {
    if (key in output) output[key] = key === "discrepancyAmount" ? signedMoney(String(output[key])) : decimalJson(output[key]);
  }
  return output as T;
}

export function isPrismaConflict(error: unknown) {
  return error instanceof Error && "code" in error && (error as { code?: string }).code === "P2002";
}

export type FinancialTx = Prisma.TransactionClient;
