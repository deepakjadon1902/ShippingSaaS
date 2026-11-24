import type { RequestHandler } from "express";
import { sessionCookieSettings } from "../../middleware/auth-boundary.js";
import { readCookie } from "./security.js";
import type { Sessions } from "./sessions.js";

export function resolveSession(sessions: Sessions, secureCookies: boolean): RequestHandler {
  const cookie = sessionCookieSettings(secureCookies);
  return async (req, res, next) => {
    const token = readCookie(req, cookie.name);
    const session = await sessions.resolve(token, req.get("Sec-Fetch-Site") !== "cross-site");
    if (session) res.locals.verifiedSession = session;
    else if (token) res.clearCookie(cookie.name, cookie.options);
    next();
  };
}
