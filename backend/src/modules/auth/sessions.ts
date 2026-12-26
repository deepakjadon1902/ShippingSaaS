import type { AuthConfig } from "../../config/auth-env.js";
import type { Prisma, PrismaClient } from "../../generated/prisma/client.js";
import { ApiError } from "../../middleware/errors.js";
import { audit, enforceDailyLoginLimit, lockUser, publicUser, publicUserSelect, type AuthRequest } from "./persistence.js";
import { isToken, newToken, sign, tokenHash } from "./security.js";

export class Sessions {
  constructor(private readonly db: PrismaClient, private readonly config: AuthConfig) {}

  async resolve(token: string | undefined, refreshIdle = true) {
    if (!isToken(token)) return;
    const record = await this.db.userSession.findUnique({
      where: { tokenHash: tokenHash(token) }, include: { user: { select: publicUserSelect } },
    });
    const now = new Date();
    if (!record || record.revokedAt || record.expiresAt <= now || record.idleExpiresAt <= now) return;
    const refreshBefore = new Date(now.getTime() - Math.min(60_000, this.config.idleTtlMs / 3));
    if (refreshIdle && record.lastSeenAt < refreshBefore) {
      await this.db.userSession.updateMany({
        where: { id: record.id, revokedAt: null, expiresAt: { gt: now }, idleExpiresAt: { gt: now },
          lastSeenAt: { lt: refreshBefore } },
        data: { lastSeenAt: now, idleExpiresAt: this.idleDeadline(now, record.expiresAt) },
      });
    }
    return {
      id: record.id, userId: record.userId, user: publicUser(record.user),
      csrfToken: sign(this.config.secret, "session-csrf", token),
    };
  }

  async issue(tx: Prisma.TransactionClient, userId: string, previous?: SessionIdentity, countDailyLogin = false) {
    const now = new Date();
    if (countDailyLogin) await enforceDailyLoginLimit(tx, this.config.secret, userId);
    if (previous) {
      await tx.userSession.updateMany({ where: { id: previous.id, revokedAt: null }, data: { revokedAt: now } });
    }
    const token = newToken();
    const expiresAt = new Date(now.getTime() + this.config.sessionTtlMs);
    await tx.userSession.create({ data: {
      userId, tokenHash: tokenHash(token), expiresAt, lastSeenAt: now, idleExpiresAt: this.idleDeadline(now, expiresAt),
    } });
    return { token, expiresAt };
  }

  async logout(request: AuthRequest, session: SessionIdentity) {
    await this.db.$transaction(async (tx) => {
      await lockUser(tx, session.userId);
      await tx.userSession.updateMany({
        where: { id: session.id, userId: session.userId, revokedAt: null }, data: { revokedAt: new Date() },
      });
      await audit(tx, request, "LOGOUT", "SUCCESS", session.userId);
    });
  }

  async requireActive(tx: Prisma.TransactionClient, session: SessionIdentity) {
    const now = new Date();
    const active = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM user_sessions WHERE id = ${session.id} AND user_id = ${session.userId}
        AND revoked_at IS NULL AND expires_at > ${now} AND idle_expires_at > ${now}
      FOR UPDATE
    `;
    if (!active.length) throw new ApiError(401, "AUTH_REQUIRED", "Sign in to access this resource.");
  }

  private idleDeadline(current: Date, absolute: Date) {
    return new Date(Math.min(current.getTime() + this.config.idleTtlMs, absolute.getTime()));
  }
}

export type SessionIdentity = { id: string; userId: string };
export type ActiveSession = NonNullable<Awaited<ReturnType<Sessions["resolve"]>>>;
