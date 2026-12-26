import { createHash } from "node:crypto";
import { CodeChallengeMethod, OAuth2Client } from "google-auth-library";
import type { AuthConfig } from "../../config/auth-env.js";
import type { PrismaClient } from "../../generated/prisma/client.js";
import { ApiError } from "../../middleware/errors.js";
import { audit, lockUser, rateLimit, uniqueConflict, type AuthRequest } from "./persistence.js";
import { isToken, newToken, sign, tokenHash, verifyPassword } from "./security.js";
import type { Credentials } from "./credentials.js";
import type { ActiveSession } from "./sessions.js";
import { email as emailSchema } from "./validation.js";

interface Challenge { state: string; nonce: string; verifier: string }
interface GoogleIdentity {
  subject: string;
  email: string;
  name: string;
  /** The provider verified the email claim in the ID token. */
  verifiedEmail: boolean;
  /** The email belongs to Gmail or a verified Google Workspace domain. */
  verifiedOwner: boolean;
}

export interface GoogleProvider {
  authorizationUrl(challenge: Challenge): string;
  exchange(challenge: Challenge, code: string): Promise<GoogleIdentity>;
}

export function createGoogleProvider(config: NonNullable<AuthConfig["google"]>): GoogleProvider {
  const client = new OAuth2Client({
    clientId: config.clientId, clientSecret: config.clientSecret, redirectUri: config.redirectUri,
    transporterOptions: { timeout: 6000, retry: false },
  });
  return {
    authorizationUrl({ state, nonce, verifier }) {
      const url = new URL(client.generateAuthUrl({
        scope: ["openid", "email", "profile"], state, prompt: "select_account",
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
        code_challenge_method: CodeChallengeMethod.S256,
      }));
      url.searchParams.set("nonce", nonce);
      return url.href;
    },
    async exchange({ nonce, verifier }, code) {
      const { tokens } = await client.getToken({ code, codeVerifier: verifier, redirect_uri: config.redirectUri });
      if (!tokens.id_token) throw googleFailed();
      const ticket = await client.verifyIdToken({ idToken: tokens.id_token, audience: config.clientId });
      const claims = ticket.getPayload();
      const email = emailSchema.safeParse(claims?.email);
      if (
        !claims || !email.success || claims.email_verified !== true ||
        !["https://accounts.google.com", "accounts.google.com"].includes(claims.iss) ||
        (claims as { nonce?: string }).nonce !== nonce || !/^[\x21-\x7e]{1,255}$/.test(claims.sub) ||
        (claims.azp && claims.azp !== config.clientId)
      ) throw googleFailed();
      const domain = email.data.split("@")[1];
      return {
        subject: claims.sub,
        email: email.data,
        name: claims.name?.trim().slice(0, 100) || "BrajMart account",
        verifiedEmail: true,
        verifiedOwner: domain === "gmail.com" || Boolean(claims.hd && domain === claims.hd.toLowerCase()),
      };
    },
  };
}

const googleFailed = () => new ApiError(400, "GOOGLE_FAILED", "Google sign-in could not be completed.");
const linkRequired = () => new ApiError(409, "GOOGLE_LINK_REQUIRED", "Sign in to your existing account to connect Google.");
const adminRequired = () => new ApiError(403, "GOOGLE_ADMIN_REQUIRED", "Use a provisioned platform administrator account for admin sign-in.");

export class GoogleFlow {
  constructor(
    private readonly db: PrismaClient, private readonly config: AuthConfig,
    private readonly provider: GoogleProvider, private readonly credentials: Credentials,
  ) {}

  private challenge(state: string): Challenge {
    return {
      state,
      nonce: sign(this.config.secret, "google-nonce", state),
      verifier: sign(this.config.secret, "google-verifier", state),
    };
  }

  async start(request: AuthRequest, link?: { session: ActiveSession; password: string }) {
    const action = link ? "GOOGLE_LINK" : "GOOGLE_LOGIN";
    await rateLimit(this.db, this.config.secret, request, action, link ? "link" : "google", link?.session.userId);
    if (link) {
      const user = await this.db.user.findUnique({ where: { id: link.session.userId } });
      if (!await verifyPassword(link.password, user?.passwordHash) || !user?.emailVerifiedAt || !user.passwordHash) {
        await audit(this.db, request, "GOOGLE_LINK", "REJECTED", link.session.userId);
        throw new ApiError(403, "LINK_REAUTH_REQUIRED", "Verify your email and confirm your password to connect Google.");
      }
      return this.begin(request, link.session.id, user.passwordHash);
    }
    return this.begin(request);
  }

  private async begin(request: AuthRequest, linkSessionId?: string, passwordHash?: string) {
    const state = newToken();
    const browser = newToken();
    const challenge = this.challenge(state);
    await this.db.$transaction(async (tx) => {
      await tx.oAuthState.create({ data: {
        stateHash: tokenHash(state), browserHash: this.browserBinding(browser, passwordHash),
        linkSessionId, expiresAt: new Date(Date.now() + 10 * 60_000),
      } });
      await audit(tx, request, linkSessionId ? "GOOGLE_LINK" : "GOOGLE_LOGIN", "REQUESTED");
    });
    return { browser, authorizationUrl: this.provider.authorizationUrl(challenge) };
  }

  private browserBinding(browser: string, passwordHash?: string) {
    return tokenHash(sign(this.config.secret, "google-browser", `${browser}\0${passwordHash ?? ""}`));
  }

  async claim(request: AuthRequest, state: string | undefined, browser: string | undefined, session?: ActiveSession) {
    await rateLimit(this.db, this.config.secret, request, "GOOGLE_LOGIN", "google");
    if (!isToken(state) || !isToken(browser)) throw googleFailed();
    const stateHash = tokenHash(state);
    const row = await this.db.oAuthState.findUnique({ where: { stateHash } });
    if (!row || (row.linkSessionId && row.linkSessionId !== session?.id)) throw googleFailed();
    const current = row.linkSessionId && session
      ? await this.db.user.findUnique({ where: { id: session.userId }, select: { passwordHash: true } }) : null;
    if (row.linkSessionId && !current?.passwordHash) throw googleFailed();
    const changed = await this.db.oAuthState.updateMany({
      where: { stateHash, browserHash: this.browserBinding(browser, current?.passwordHash ?? undefined),
        expiresAt: { gt: new Date() }, consumedAt: null },
      data: { consumedAt: new Date() },
    });
    if (!changed.count) throw googleFailed();
    return { challenge: this.challenge(state), linkPasswordHash: current?.passwordHash ?? undefined };
  }

  async finish(
    request: AuthRequest, claim: Awaited<ReturnType<GoogleFlow["claim"]>>, code: string, current?: ActiveSession,
    adminOnly = false,
  ) {
    const profile = await this.provider.exchange(claim.challenge, code);
    if (claim.linkPasswordHash && current) return this.link(request, profile, current, claim.linkPasswordHash);
    const subject = tokenHash(profile.subject);
    let issued;
    try {
      issued = await this.db.$transaction(async (tx) => {
        const existing = await tx.oAuthAccount.findUnique({
          where: { provider_subject: { provider: "google", subject } },
          select: { userId: true },
        });
        let userId = existing?.userId;
        let createdUser = false;
        if (userId) {
          if (!await lockUser(tx, userId)) throw googleFailed();
          if (adminOnly && !await tx.platformRoleGrant.findUnique({ where: { userId }, select: { userId: true } })) {
            throw adminRequired();
          }
        } else {
          const collision = await tx.user.findUnique({ where: { email: profile.email }, select: { id: true } });
          if (collision) {
            // Google ID tokens are accepted only after email_verified has been
            // validated above. Keep this guard here as a second boundary so a
            // custom provider can never merge an unverified email account.
            if (!profile.verifiedEmail) throw linkRequired();
            userId = collision.id;
            if (!await lockUser(tx, userId)) throw googleFailed();
            if (adminOnly && !await tx.platformRoleGrant.findUnique({ where: { userId }, select: { userId: true } })) {
              throw adminRequired();
            }
            await tx.oAuthAccount.create({ data: { provider: "google", subject, userId } });
          } else {
            if (adminOnly) throw adminRequired();
            const user = await tx.user.create({
              data: {
                email: profile.email, name: profile.name, emailVerifiedAt: profile.verifiedOwner ? new Date() : null,
                oauthAccounts: { create: { provider: "google", subject } },
              },
              select: { id: true },
            });
            userId = user.id;
            createdUser = true;
          }
        }
        const session = await this.credentials.sessions.issue(tx, userId, current, true);
        await audit(tx, request, "GOOGLE_LOGIN", "SUCCESS", userId);
        return { ...session, verifyUserId: createdUser && !profile.verifiedOwner ? userId : undefined };
      });
    } catch (error) {
      if (uniqueConflict(error)) throw linkRequired();
      throw error;
    }
    if (issued.verifyUserId) {
      await this.credentials.sendOAuthVerification(request, issued.verifyUserId, profile.email);
    }
    return issued;
  }

  private async link(request: AuthRequest, profile: GoogleIdentity, session: ActiveSession, expectedHash: string) {
    const subject = tokenHash(profile.subject);
    try {
      return await this.db.$transaction(async (tx) => {
        const user = await lockUser(tx, session.userId);
        await this.credentials.sessions.requireActive(tx, session);
        if (!user?.emailVerifiedAt || user.passwordHash !== expectedHash || user.email !== profile.email) {
          throw googleFailed();
        }
        const linked = await tx.oAuthAccount.findUnique({
          where: { provider_subject: { provider: "google", subject } }, select: { userId: true },
        });
        if (linked && linked.userId !== user.id) throw googleFailed();
        if (!linked) await tx.oAuthAccount.create({
          data: { provider: "google", subject, userId: user.id },
        });
        const issued = await this.credentials.sessions.issue(tx, user.id, session);
        await audit(tx, request, "GOOGLE_LINK", "SUCCESS", user.id);
        return issued;
      });
    } catch (error) {
      if (uniqueConflict(error)) throw googleFailed();
      throw error;
    }
  }

  async rejected(request: AuthRequest, linking: boolean, userId?: string) {
    await audit(this.db, request, linking ? "GOOGLE_LINK" : "GOOGLE_LOGIN", "REJECTED", userId);
  }
}
