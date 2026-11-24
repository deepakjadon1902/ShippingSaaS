import express from "express";
import type { Router } from "express";
import helmet from "helmet";
import type { Logger } from "pino";
import { z } from "zod";
import type { AppConfig } from "./config/env.js";
import { requireAuthenticatedSession } from "./middleware/auth-boundary.js";
import { allowBrowserOrigins, requireTrustedMutationOrigin } from "./middleware/browser-policy.js";
import { ApiError, errorHandler, notFound } from "./middleware/errors.js";
import { requestContext } from "./middleware/request-context.js";

interface Dependencies {
  logger: Logger;
  checkReadiness: () => Promise<boolean>;
  auth?: Router;
  tenants?: Router;
  platform?: Router;
  webhooks?: Router;
  trackingWebhooks?: Router;
  trustedProxies?: string[];
}

const emptyQuery = z.strictObject({});

function createReadinessProbe(check: Dependencies["checkReadiness"]) {
  let inFlight: Promise<boolean> | undefined;
  return async () => {
    inFlight ??= Promise.resolve().then(check).catch(() => false).finally(() => { inFlight = undefined; });
    let timer: NodeJS.Timeout | undefined;
    try {
      const deadline = new Promise<false>((resolve) => { timer = setTimeout(resolve, 1500, false); });
      return await Promise.race([inFlight, deadline]);
    } finally {
      clearTimeout(timer);
    }
  };
}

export function createApp(config: AppConfig, { logger, checkReadiness, auth, tenants, platform, webhooks, trackingWebhooks, trustedProxies }: Dependencies) {
  const app = express();
  const router = express.Router();
  const ready = createReadinessProbe(checkReadiness);
  app.disable("x-powered-by");
  if (trustedProxies?.length) app.set("trust proxy", trustedProxies);
  app.use(requestContext(logger));
  app.use(helmet({ strictTransportSecurity: config.secureCookies ? undefined : false }));

  router.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });
  if (webhooks) router.use("/webhooks", webhooks);
  if (trackingWebhooks) router.use("/tracking-webhooks", trackingWebhooks);
  router.use(allowBrowserOrigins(config.allowedOrigins));
  router.use(requireTrustedMutationOrigin(config.allowedOrigins));
  router.use(express.json({ limit: "64kb", inflate: false }));

  router.get("/health/live", (req, res) => {
    if (!emptyQuery.safeParse(req.query).success) {
      throw new ApiError(422, "VALIDATION_FAILED", "This endpoint does not accept query parameters.");
    }
    res.json({ data: { status: "ok" } });
  });
  router.get("/health/ready", async (req, res) => {
    if (!emptyQuery.safeParse(req.query).success) {
      throw new ApiError(422, "VALIDATION_FAILED", "This endpoint does not accept query parameters.");
    }
    if (!await ready()) {
      throw new ApiError(503, "DATABASE_UNAVAILABLE", "The database or required schema is unavailable.");
    }
    res.json({ data: { status: "ready" } });
  });
  if (auth) router.use("/auth", auth);
  else {
    router.get(["/auth/session", "/auth/me"], requireAuthenticatedSession);
    router.use("/auth", () => { throw new ApiError(503, "AUTH_UNAVAILABLE", "Authentication is unavailable."); });
  }
  if (tenants) router.use("/tenants", tenants);
  if (platform) router.use("/platform", platform);
  app.use("/api/v1", router);
  app.use(notFound);
  app.use(errorHandler(logger));
  return app;
}
