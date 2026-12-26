import { randomInt } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { Logger } from "pino";
import type { z } from "zod";
import type { AuthConfig } from "../../config/auth-env.js";
import type { Prisma, PrismaClient } from "../../generated/prisma/client.js";
import { ApiError } from "../../middleware/errors.js";
import type { AuthMailer } from "./email-delivery.js";
import { audit, lockUser, rateLimit, uniqueConflict, type AuthRequest } from "./persistence.js";
import { hashPassword, newToken, sign, tokenHash, verifyPassword } from "./security.js";
import { Sessions, type SessionIdentity } from "./sessions.js";
import type { changePasswordInput, loginInput, registerInput, resetInput, resetOtpInput } from "./validation.js";

const minute = 60_000;
const invalidCredentials = () => new ApiError(401, "INVALID_CREDENTIALS", "Email or password is incorrect.");
const invalidLink = () => new ApiError(400, "INVALID_LINK", "This link is invalid, expired or already used.");
const invalidOtp = () => new ApiError(400, "INVALID_RESET_CODE", "That code is incorrect or expired. Request a new code when available.");

export class Credentials {
  readonly sessions: Sessions;

  constructor(
    private readonly db: PrismaClient,
    private readonly config: AuthConfig,
    private readonly mailer: AuthMailer,
    private readonly logger: Logger,
    private readonly publicMailResponseMs = 2700,
  ) {
    this.sessions = new Sessions(db, config);
  }

  async register(request: AuthRequest, input: z.output<typeof registerInput>) {
    const principal = await rateLimit(this.db, this.config.secret, request, "REGISTER", "register", input.email);
    const passwordHash = await hashPassword(input.password);
    const token = newToken();
    try {
      await this.db.$transaction(async (tx) => {
        const { id } = await tx.user.create({
          data: { email: input.email, name: input.name, phone: input.phone, businessName: input.businessName, passwordHash },
          select: { id: true },
        });
        await this.storeEmailToken(tx, "verification", id, token);
        await audit(tx, request, "REGISTER", "SUCCESS", id, principal);
      });
    } catch (error) {
      if (!uniqueConflict(error)) throw error;
      await audit(this.db, request, "REGISTER", "REJECTED", undefined, principal);
      throw new ApiError(409, "REGISTRATION_UNAVAILABLE", "An account could not be created. Try signing in or resetting your password.");
    }
    return this.deliver(request, input.email, "verification", token);
  }

  async login(request: AuthRequest, input: z.output<typeof loginInput>, previous?: SessionIdentity) {
    const principal = await rateLimit(this.db, this.config.secret, request, "LOGIN", "login", input.email);
    const user = await this.db.user.findUnique({ where: { email: input.email }, select: { id: true, passwordHash: true } });
    if (!await verifyPassword(input.password, user?.passwordHash) || !user) {
      await audit(this.db, request, "LOGIN", "REJECTED", user?.id, principal);
      throw invalidCredentials();
    }
    return this.db.$transaction(async (tx) => {
      const current = await lockUser(tx, user.id);
      if (!current || current.passwordHash !== user.passwordHash) throw invalidCredentials();
      if (input.admin && !await tx.platformRoleGrant.findUnique({ where: { userId: user.id }, select: { userId: true } })) {
        throw new ApiError(403, "ADMIN_REQUIRED", "This account is not provisioned as a platform administrator.");
      }
      const session = await this.sessions.issue(tx, user.id, previous, true);
      await audit(tx, request, "LOGIN", "SUCCESS", user.id, principal);
      return session;
    });
  }

  async requestEmail(request: AuthRequest, email: string, purpose: "verification" | "reset") {
    const action = purpose === "verification" ? "RESEND_VERIFICATION" : "FORGOT_PASSWORD";
    const principal = await rateLimit(this.db, this.config.secret, request, action,
      purpose === "verification" ? "resend" : "forgotDaily", email);
    await Promise.all([delay(this.publicMailResponseMs), this.issueRequestedEmail(request, email, purpose, principal)]);
  }

  async verifyResetOtp(request: AuthRequest, input: z.output<typeof resetOtpInput>) {
    const principal = await rateLimit(this.db, this.config.secret, request, "RESET_PASSWORD_OTP", "reset", input.email);
    const candidate = await this.db.user.findUnique({ where: { email: input.email }, select: { id: true } });
    const digest = tokenHash(sign(this.config.secret, "password-reset-otp", input.otp));
    const resetToken = candidate && await this.db.$transaction(async (tx) => {
      const user = await lockUser(tx, candidate.id);
      const now = new Date();
      if (!user) return undefined;
      const claimed = await tx.passwordResetToken.updateMany({
        where: { userId: user.id, tokenHash: digest, consumedAt: null, expiresAt: { gt: now } }, data: { consumedAt: now },
      });
      if (!claimed.count) return undefined;
      const token = newToken();
      await this.storePasswordResetToken(tx, user.id, tokenHash(token), 30);
      await audit(tx, request, "RESET_PASSWORD_OTP", "SUCCESS", user.id, principal);
      return token;
    });
    if (!resetToken) {
      await audit(this.db, request, "RESET_PASSWORD_OTP", "REJECTED", candidate?.id, principal);
      throw invalidOtp();
    }
    return resetToken;
  }

  async sendOAuthVerification(request: AuthRequest, userId: string, email: string) {
    const token = newToken();
    const created = await this.db.$transaction(async (tx) => {
      const user = await lockUser(tx, userId);
      if (!user || user.emailVerifiedAt) return false;
      await this.storeEmailToken(tx, "verification", userId, token);
      return true;
    });
    if (created) await this.deliver(request, email, "verification", token);
  }

  private async issueRequestedEmail(
    request: AuthRequest, email: string, purpose: "verification" | "reset", principal: string | undefined,
  ) {
    const action = purpose === "verification" ? "RESEND_VERIFICATION" : "FORGOT_PASSWORD";
    const candidate = await this.db.user.findUnique({ where: { email }, select: { id: true } });
    const token = purpose === "reset" ? String(randomInt(100000, 1000000)).padStart(6, "0") : newToken();
    const issued = await this.db.$transaction(async (tx) => {
      const user = candidate ? await lockUser(tx, candidate.id) : null;
      await audit(tx, request, action, "REQUESTED", user?.id, principal);
      if (!user || (purpose === "verification" && !!user.emailVerifiedAt)) return false;
      if (purpose === "verification") await this.storeEmailToken(tx, purpose, user.id, token);
      else await this.storeResetOtp(tx, user.id, token);
      return true;
    });
    if (issued) await this.deliver(request, email, purpose, token);
  }

  async verifyEmail(request: AuthRequest, token: string) {
    await rateLimit(this.db, this.config.secret, request, "VERIFY_EMAIL", "verification", tokenHash(token));
    const digest = tokenHash(token);
    const candidate = await this.db.emailVerificationToken.findUnique({ where: { tokenHash: digest } });
    const verified = candidate && await this.db.$transaction(async (tx) => {
      const user = await lockUser(tx, candidate.userId);
      const now = new Date();
      if (!user || user.emailVerifiedAt) return false;
      const claimed = await tx.emailVerificationToken.updateMany({
        where: { tokenHash: digest, consumedAt: null, expiresAt: { gt: now } }, data: { consumedAt: now },
      });
      if (!claimed.count) return false;
      await tx.user.update({ where: { id: user.id }, data: { emailVerifiedAt: now } });
      await tx.emailVerificationToken.updateMany({ where: { userId: user.id, consumedAt: null }, data: { consumedAt: now } });
      await audit(tx, request, "VERIFY_EMAIL", "SUCCESS", user.id);
      return true;
    });
    if (!verified) {
      await audit(this.db, request, "VERIFY_EMAIL", "REJECTED");
      throw invalidLink();
    }
  }

  async resetPassword(request: AuthRequest, input: z.output<typeof resetInput>) {
    const digest = tokenHash(input.token);
    await rateLimit(this.db, this.config.secret, request, "RESET_PASSWORD", "reset", digest);
    const candidate = await this.db.passwordResetToken.findFirst({
      where: { tokenHash: digest, consumedAt: null, expiresAt: { gt: new Date() } },
    });
    const successful = candidate && await this.replacePassword(request, candidate.userId, digest,
      await hashPassword(input.password));
    if (!successful) {
      await audit(this.db, request, "RESET_PASSWORD", "REJECTED");
      throw invalidLink();
    }
  }

  async changePassword(request: AuthRequest, session: SessionIdentity, input: z.output<typeof changePasswordInput>) {
    const principal = await rateLimit(this.db, this.config.secret, request, "CHANGE_PASSWORD", "reset", session.userId);
    const passwordHash = await hashPassword(input.password);
    const changed = await this.db.$transaction(async (tx) => {
      const user = await lockUser(tx, session.userId);
      await this.sessions.requireActive(tx, session);
      if (!user || !await verifyPassword(input.currentPassword, user.passwordHash)) return false;
      const now = new Date();
      await tx.user.update({ where: { id: user.id }, data: { passwordHash } });
      await tx.userSession.updateMany({ where: { userId: user.id, id: { not: session.id }, revokedAt: null }, data: { revokedAt: now } });
      await audit(tx, request, "CHANGE_PASSWORD", "SUCCESS", user.id, principal);
      return true;
    });
    if (!changed) {
      await audit(this.db, request, "CHANGE_PASSWORD", "REJECTED", session.userId, principal);
      throw invalidCredentials();
    }
  }

  private async replacePassword(request: AuthRequest, userId: string, digest: string, passwordHash: string) {
    return this.db.$transaction(async (tx) => {
      const user = await lockUser(tx, userId);
      const now = new Date();
      if (!user) return false;
      const claimed = await tx.passwordResetToken.updateMany({
        where: { tokenHash: digest, consumedAt: null, expiresAt: { gt: now } }, data: { consumedAt: now },
      });
      if (!claimed.count) return false;
      await tx.user.update({ where: { id: user.id }, data: { passwordHash } });
      await tx.passwordResetToken.updateMany({ where: { userId: user.id, consumedAt: null }, data: { consumedAt: now } });
      await tx.userSession.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: now } });
      await audit(tx, request, "RESET_PASSWORD", "SUCCESS", user.id);
      return true;
    });
  }

  private async storeEmailToken(
    tx: Prisma.TransactionClient, purpose: "verification" | "reset", userId: string, token: string,
  ) {
    const expiresAt = new Date(Date.now() + (purpose === "verification" ? 1440 : 30) * minute);
    const data = { userId, tokenHash: tokenHash(token), expiresAt };
    if (purpose === "verification") await tx.emailVerificationToken.create({ data });
    else await tx.passwordResetToken.create({ data });
  }

  private storeResetOtp(tx: Prisma.TransactionClient, userId: string, otp: string) {
    return this.storePasswordResetToken(tx, userId, tokenHash(sign(this.config.secret, "password-reset-otp", otp)), 10);
  }

  private storePasswordResetToken(tx: Prisma.TransactionClient, userId: string, digest: string, minutes: number) {
    return tx.passwordResetToken.create({ data: { userId, tokenHash: digest, expiresAt: new Date(Date.now() + minutes * minute) } });
  }

  private async deliver(request: AuthRequest, to: string, purpose: "verification" | "reset", token: string) {
    const path = purpose === "verification" ? "/verify-email" : "/reset-password";
    const reference = purpose === "verification" ? tokenHash(token) : tokenHash(sign(this.config.secret, "password-reset-otp", token));
    const result = await this.mailer.send({
      to, purpose, reference, link: purpose === "verification" ? `${this.config.frontendOrigin}${path}#token=${token}` : undefined,
      otp: purpose === "reset" ? token : undefined,
    }).catch(() => "unavailable" as const);
    if (result === "unavailable") {
      this.logger.warn({ requestId: request.requestId, purpose }, "Authentication email unavailable");
    }
    return result;
  }
}
