import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { argon2id, hash, verify } from "argon2";
import type { Request } from "express";

export const newToken = () => randomBytes(32).toString("base64url");
export const tokenHash = (value: string) => createHash("sha256").update(value).digest("hex");
export const isToken = (value: string | undefined): value is string => !!value && /^[A-Za-z0-9_-]{43}$/.test(value);
export const sign = (secret: Buffer, purpose: string, value: string) =>
  createHmac("sha256", secret).update(purpose).update("\0").update(value).digest("base64url");

export function equalTokens(left: string, right: string) {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length > 0 && a.length === b.length && timingSafeEqual(a, b);
}

export function readCookie(request: Request, name: string) {
  const prefix = `${name}=`;
  const matches = request.headers.cookie?.split(";").map((value) => value.trim()).filter((value) => value.startsWith(prefix));
  return matches?.length === 1 ? matches[0]?.slice(prefix.length) : undefined;
}

export const hashPassword = (value: string) => hash(value, {
  type: argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1,
});

// Warm the same cost used for real passwords before the first anonymous login.
const dummyHash = hashPassword(newToken());
export async function verifyPassword(candidate: string, stored: string | null | undefined) {
  if (stored) return verify(stored, candidate);
  await verify(await dummyHash, candidate);
  return false;
}
