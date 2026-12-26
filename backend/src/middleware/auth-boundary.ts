import { timingSafeEqual } from "node:crypto";
import type { CookieOptions, RequestHandler, Response } from "express";
import type { ActiveSession } from "../modules/auth/sessions.js";
import { ApiError } from "./errors.js";

export function verifiedSession(res: Response): ActiveSession | undefined {
  return res.locals.verifiedSession as ActiveSession | undefined;
}

export function authenticatedSession(res: Response): ActiveSession {
  const session = verifiedSession(res);
  if (!session) throw new ApiError(401, "AUTH_REQUIRED", "Sign in to access this resource.");
  return session;
}

export const requireAuthenticatedSession: RequestHandler = (_req, res, next) => {
  if (!verifiedSession(res)) {
    next(new ApiError(401, "AUTH_REQUIRED", "Sign in to access this resource."));
    return;
  }
  next();
};

export const requireSessionCsrf: RequestHandler = (req, res, next) => {
  const session = verifiedSession(res);
  if (!session) {
    next(new ApiError(401, "AUTH_REQUIRED", "Sign in to access this resource."));
    return;
  }
  const supplied = Buffer.from(req.get("X-CSRF-Token") ?? "");
  const expected = Buffer.from(session.csrfToken);
  if (!expected.length || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    next(new ApiError(403, "CSRF_INVALID", "The request could not be verified."));
    return;
  }
  next();
};

export const enforceSessionMutationCsrf: RequestHandler = (req, res, next) => {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  return requireSessionCsrf(req, res, next);
};

export function sessionCookieSettings(secure: boolean): { name: string; options: CookieOptions } {
  return {
    name: secure ? "__Host-brajmart_session" : "brajmart_session",
    // The production frontend and API are hosted on different sites
    // (Vercel and Render). SameSite=Lax prevents that frontend from sending
    // the authenticated cookie on its credentialed API requests. Cross-site
    // cookies are only enabled with Secure, and state-changing requests still
    // require the existing CORS and CSRF checks.
    options: { httpOnly: true, secure, sameSite: secure ? "none" : "lax", path: "/" },
  };
}
