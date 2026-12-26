import type { Prisma, PrismaClient } from "../../generated/prisma/client.js";
import { ApiError } from "../../middleware/errors.js";
import { sign, tokenHash } from "./security.js";

export interface AuthRequest {
  requestId: string;
  ip: string;
}

type Action = "REGISTER" | "LOGIN" | "LOGOUT" | "VERIFY_EMAIL" | "RESEND_VERIFICATION" |
  "FORGOT_PASSWORD" | "RESET_PASSWORD" | "RESET_PASSWORD_OTP" | "CHANGE_PASSWORD" | "GOOGLE_LOGIN" | "GOOGLE_LINK";
type Outcome = "SUCCESS" | "REJECTED" | "REQUESTED" | "RATE_LIMITED";

export const dailyLoginLimit = 10;
const dayMs = 24 * 60 * 60_000;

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
  resend: [60, 3, 45], forgot: [60, 3, 45], forgotDaily: [1440, 1, 10], reset: [15, 12, 90],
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

/**
 * Consume one successful sign-in from the account's UTC-calendar-day budget.
 * This runs inside the session transaction, so a denied sign-in cannot create
 * or rotate a session and the counter remains at the configured limit.
 */
export async function enforceDailyLoginLimit(
  tx: Prisma.TransactionClient, secret: Buffer, userId: string,
) {
  const now = Date.now();
  const bucket = Math.floor(now / dayMs);
  const expiresAt = new Date((bucket + 1) * dayMs);
  const id = tokenHash(sign(secret, `rate:LOGIN:daily:${bucket}`, userId));
  await tx.$executeRaw`
    INSERT INTO auth_rate_limits (id, count, expires_at) VALUES (${id}, 1, ${expiresAt})
    ON DUPLICATE KEY UPDATE count = LEAST(count + 1, 1000000)
  `;
  const counter = await tx.authRateLimit.findUniqueOrThrow({ where: { id } });
  if (counter.count <= dailyLoginLimit) return;
  throw new ApiError(429, "DAILY_LOGIN_LIMIT", "The daily sign-in limit has been reached. Try again tomorrow.", {
    retryAfter: Math.max(1, Math.ceil((expiresAt.getTime() - now) / 1000)),
  });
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
