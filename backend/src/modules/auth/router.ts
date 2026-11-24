import { Router, type Request, type Response } from "express";
import type { Logger } from "pino";
import { z } from "zod";
import type { AuthConfig } from "../../config/auth-env.js";
import type { PrismaClient } from "../../generated/prisma/client.js";
import { authenticatedSession, requireAuthenticatedSession, requireSessionCsrf, sessionCookieSettings,
  verifiedSession } from "../../middleware/auth-boundary.js";
import { ApiError } from "../../middleware/errors.js";
import { Credentials } from "./credentials.js";
import { createAuthMailer, type AuthMailer } from "./email-delivery.js";
import { createGoogleProvider, GoogleFlow, type GoogleProvider } from "./google.js";
import type { AuthRequest } from "./persistence.js";
import { equalTokens, isToken, newToken, readCookie, sign } from "./security.js";
import { resolveSession } from "./session-middleware.js";
import { emailInput, linkInput, loginInput, opaque, registerInput, resetInput, tokenInput, validate } from "./validation.js";

const csrfTtl = 30 * 60_000;
const oauthTtl = 10 * 60_000;
const methodsWithNoWrite = new Set(["GET", "HEAD", "OPTIONS"]);
const callbackQuery = z.object({ state: opaque, code: z.string().min(1).max(2048).optional(),
  error: z.string().min(1).max(120).optional() });

function requestContext(req: Request, res: Response): AuthRequest {
  return { requestId: String(res.getHeader("X-Request-ID")), ip: req.ip ?? req.socket.remoteAddress ?? "unknown" };
}

function validAnonymousCsrf(token: string | undefined, config: AuthConfig): token is string {
  if (!token || token.length > 110) return false;
  const [expiry, nonce, signature, ...extra] = token.split(".");
  if (!expiry || !/^\d{13}$/.test(expiry) || !isToken(nonce) || !isToken(signature) || extra.length) return false;
  const now = Date.now();
  const expires = Number(expiry);
  return expires > now && expires <= now + csrfTtl &&
    equalTokens(signature, sign(config.secret, "anonymous-csrf", `${expiry}.${nonce}`));
}

interface RouterDependencies {
  database: PrismaClient;
  config: AuthConfig;
  logger: Logger;
  mailer?: AuthMailer;
  googleProvider?: GoogleProvider;
  publicMailResponseMs?: number;
}

export function createAuthRouter({ database, config, logger, mailer, googleProvider, publicMailResponseMs }: RouterDependencies) {
  const router = Router();
  const sessionCookie = sessionCookieSettings(config.secureCookies);
  const cookiePrefix = config.secureCookies ? "__Host-" : "";
  const csrfCookie = `${cookiePrefix}brajmart_csrf`;
  const googleCookie = `${cookiePrefix}brajmart_oauth`;
  const credentials = new Credentials(database, config, mailer ?? createAuthMailer(config.mail), logger, publicMailResponseMs);
  const provider = googleProvider ?? (config.google ? createGoogleProvider(config.google) : undefined);
  const google = provider ? new GoogleFlow(database, config, provider, credentials) : undefined;

  function setSession(res: Response, { token, expiresAt }: { token: string; expiresAt: Date }) {
    res.clearCookie(csrfCookie, sessionCookie.options);
    res.cookie(sessionCookie.name, token, { ...sessionCookie.options, expires: expiresAt });
  }
  const redirect = (res: Response, path: string) => res.redirect(303, `${config.frontendOrigin}${path}`);

  router.use(resolveSession(credentials.sessions, config.secureCookies));
  router.use((req, res, next) => {
    if (methodsWithNoWrite.has(req.method)) {
      next();
      return;
    }
    if (verifiedSession(res)) {
      requireSessionCsrf(req, res, next);
      return;
    }
    const cookie = readCookie(req, csrfCookie);
    if (!validAnonymousCsrf(cookie, config) || !equalTokens(req.get("X-CSRF-Token") ?? "", cookie)) {
      throw new ApiError(403, "CSRF_INVALID", "The request could not be verified.");
    }
    next();
  });

  router.get("/csrf", (req, res) => {
    const active = verifiedSession(res);
    let csrfToken = active?.csrfToken ?? readCookie(req, csrfCookie);
    if (!active && !validAnonymousCsrf(csrfToken, config)) {
      const unsigned = `${Date.now() + csrfTtl}.${newToken()}`;
      csrfToken = `${unsigned}.${sign(config.secret, "anonymous-csrf", unsigned)}`;
      res.cookie(csrfCookie, csrfToken, { ...sessionCookie.options, maxAge: csrfTtl });
    }
    res.json({ data: { csrfToken, googleEnabled: Boolean(google) } });
  });
  router.get("/me", requireAuthenticatedSession, (_req, res) => {
    res.json({ data: authenticatedSession(res).user });
  });
  router.get("/session", requireAuthenticatedSession, (_req, res) => {
    res.json({ data: { userId: authenticatedSession(res).userId } });
  });
  router.post("/register", async (req, res) => {
    const emailDelivery = await credentials.register(requestContext(req, res), validate(registerInput, req.body));
    res.status(201).json({ data: { emailDelivery } });
  });
  router.post("/login", async (req, res) => {
    const issued = await credentials.login(requestContext(req, res), validate(loginInput, req.body), verifiedSession(res));
    setSession(res, issued);
    res.status(204).end();
  });
  router.post("/logout", requireAuthenticatedSession, async (req, res) => {
    await credentials.sessions.logout(requestContext(req, res), authenticatedSession(res));
    res.clearCookie(sessionCookie.name, sessionCookie.options);
    res.clearCookie(googleCookie, sessionCookie.options);
    res.status(204).end();
  });
  router.post("/verify-email", async (req, res) => {
    await credentials.verifyEmail(requestContext(req, res), validate(tokenInput, req.body).token);
    res.status(204).end();
  });
  for (const [path, purpose] of [["/resend-verification", "verification"], ["/forgot-password", "reset"]] as const) {
    router.post(path, async (req, res) => {
      await credentials.requestEmail(requestContext(req, res), validate(emailInput, req.body).email, purpose);
      res.status(202).json({ data: { status: "accepted" } });
    });
  }
  router.post("/reset-password", async (req, res) => {
    await credentials.resetPassword(requestContext(req, res), validate(resetInput, req.body));
    res.status(204).end();
  });
  router.get("/google", async (req, res) => {
    if (!google) throw new ApiError(503, "GOOGLE_UNAVAILABLE", "Google sign-in is unavailable.");
    const attempt = await google.start(requestContext(req, res));
    res.cookie(googleCookie, attempt.browser, { ...sessionCookie.options, maxAge: oauthTtl });
    res.redirect(302, attempt.authorizationUrl);
  });
  router.post("/google/link", requireAuthenticatedSession, async (req, res) => {
    if (!google) throw new ApiError(503, "GOOGLE_UNAVAILABLE", "Google sign-in is unavailable.");
    const attempt = await google.start(requestContext(req, res), {
      session: authenticatedSession(res), password: validate(linkInput, req.body).password,
    });
    res.cookie(googleCookie, attempt.browser, { ...sessionCookie.options, maxAge: oauthTtl });
    res.json({ data: { authorizationUrl: attempt.authorizationUrl } });
  });
  router.get("/google/callback", async (req, res) => {
    if (!google) throw new ApiError(503, "GOOGLE_UNAVAILABLE", "Google sign-in is unavailable.");
    const parsed = callbackQuery.safeParse(req.query);
    if (!parsed.success) throw new ApiError(400, "GOOGLE_FAILED", "Google sign-in could not be completed.");
    const request = requestContext(req, res);
    const current = verifiedSession(res);
    const claim = await google.claim(request, parsed.data.state, readCookie(req, googleCookie), current).catch(async (error: unknown) => {
      if (error instanceof ApiError && error.code === "GOOGLE_FAILED") await google.rejected(request, false);
      throw error;
    });
    res.clearCookie(googleCookie, sessionCookie.options);
    const linking = Boolean(claim.linkPasswordHash);
    const failurePath = linking ? "/account?error=google_failed" : "/login?error=google_failed";
    if (parsed.data.error || !parsed.data.code) {
      await google.rejected(request, linking, linking ? current?.userId : undefined);
      redirect(res, failurePath);
      return;
    }
    try {
      const issued = await google.finish(request, claim, parsed.data.code, current);
      setSession(res, issued);
      redirect(res, "/account");
    } catch (error) {
      await google.rejected(request, linking, linking ? current?.userId : undefined);
      redirect(res, error instanceof ApiError && error.code === "GOOGLE_LINK_REQUIRED"
        ? "/login?error=google_link_required" : failurePath);
    }
  });
  return router;
}
