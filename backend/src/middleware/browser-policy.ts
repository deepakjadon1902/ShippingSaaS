import cors from "cors";
import type { RequestHandler } from "express";
import { ApiError } from "./errors.js";

export function allowBrowserOrigins(origins: ReadonlySet<string>): RequestHandler {
  const handleCors = cors({
    origin: (origin, callback) => callback(null, !!origin && origins.has(origin)),
    credentials: true,
    methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "X-CSRF-Token", "Idempotency-Key", "If-Match"],
    exposedHeaders: ["X-Request-ID", "Retry-After"],
    maxAge: 600,
  });
  return (req, res, next) => {
    res.vary("Origin");
    const origin = req.get("Origin");
    if (origin !== undefined && !origins.has(origin)) {
      next(new ApiError(403, "ORIGIN_FORBIDDEN", "The request origin is not allowed."));
      return;
    }
    handleCors(req, res, next);
  };
}

const safeMethods = new Set(["GET", "HEAD", "OPTIONS"]);

export function requireTrustedMutationOrigin(origins: ReadonlySet<string>): RequestHandler {
  return (req, _res, next) => {
    const origin = req.get("Origin");
    if (!safeMethods.has(req.method) && (!origin || !origins.has(origin))) {
      next(new ApiError(403, "ORIGIN_REQUIRED", "An approved browser origin is required."));
      return;
    }
    next();
  };
}
