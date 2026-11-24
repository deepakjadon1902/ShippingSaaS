import type { Prisma, PrismaClient } from "../../generated/prisma/client.js";
import { ApiError } from "../../middleware/errors.js";
import { sign, tokenHash } from "./security.js";

export interface AuthRequest {
  requestId: string;
  ip: string;
}

type Action = "REGISTER" | "LOGIN" | "LOGOUT" | "VERIFY_EMAIL" | "RESEND_VERIFICATION" |
  "FORGOT_PASSWORD" | "RESET_PASSWORD" | "GOOGLE_LOGIN" | "GOOGLE_LINK";
type Outcome = "SUCCESS" | "REJECTED" | "REQUESTED" | "RATE_LIMITED";

export function audit(
  db: Prisma.TransactionClient, request: AuthRequest, action: Action, outcome: Outcome,
  userId?: string, principalHash?: string,
) {
  return db.authenticationAuditEvent.create({
    data: { requestId: request.requestId, action, outcome, userId, principalHash },
  });
}

const durations = {
  login: [15, 8, 120], register: [60, 5, 45], verification: [15, 12, 90],
  resend: [60, 3, 45], forgot: [60, 3, 45], reset: [15, 12, 90],
  google: [15, 25, 120], link: [15, 8, 90],
} as const;

export async function rateLimit(
  db: PrismaClient, secret: Buffer, request: AuthRequest, action: Action,
  operation: keyof typeof durations, identity?: string,
) {
  const [minutes, identityLimit, ipLimit] = durations[operation];
  const now = Date.now();
  const windowMs = minutes * 60_000;
  const bucket = Math.floor(now / windowMs);
  const expiresAt = new Date((bucket + 1) * windowMs);
  const principalHash = identity ? tokenHash(sign(secret, "audit-principal", identity)) : undefined;
  const keys: { value: string; scope: string; limit: number }[] = [{ value: request.ip, scope: "ip", limit: ipLimit }];
  if (identity) keys.push({ value: identity, scope: "identity", limit: identityLimit });
  const denied = await db.$transaction(async (tx) => {
    for (const key of keys) {
      const id = tokenHash(sign(secret, `rate:${operation}:${key.scope}:${bucket}`, key.value));
      await tx.$executeRaw`
        INSERT INTO auth_rate_limits (id, count, expires_at) VALUES (${id}, 1, ${expiresAt})
        ON DUPLICATE KEY UPDATE count = LEAST(count + 1, 1000000)
      `;
      const counter = await tx.authRateLimit.findUniqueOrThrow({ where: { id } });
      if (counter.count <= key.limit) continue;
      if (counter.count === key.limit + 1) await audit(tx, request, action, "RATE_LIMITED", undefined, principalHash);
      return true;
    }
    return false;
  });
  if (denied) {
    throw new ApiError(429, "RATE_LIMITED", "Too many attempts. Try again later.", {
      retryAfter: Math.max(1, Math.ceil((expiresAt.getTime() - now) / 1000)),
    });
  }
  return principalHash;
}

export async function lockUser(tx: Prisma.TransactionClient, id: string) {
  await tx.$queryRaw`SELECT id FROM users WHERE id = ${id} FOR UPDATE`;
  return tx.user.findUnique({ where: { id } });
}

export function uniqueConflict(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error && error.code === "P2002";
}

export const publicUserSelect = {
  id: true, email: true, name: true, phone: true, businessName: true,
  emailVerifiedAt: true, passwordHash: true,
  oauthAccounts: { where: { provider: "google" }, select: { id: true } },
} satisfies Prisma.UserSelect;

export function publicUser(user: Prisma.UserGetPayload<{ select: typeof publicUserSelect }>) {
  return {
    id: user.id, email: user.email, name: user.name, phone: user.phone, businessName: user.businessName,
    emailVerified: user.emailVerifiedAt !== null,
    googleLinked: user.oauthAccounts.length > 0,
    passwordConfigured: user.passwordHash !== null,
  };
}
