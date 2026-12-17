import express from "express";
import type { Router } from "express";
import helmet from "helmet";
import type { Logger } from "pino";
import { z } from "zod";
import type { AppConfig } from "./config/env.js";
import type { DatabaseReadiness } from "./database/client.js";
import type { WorkerQueue } from "./generated/prisma/enums.js";
import { requireAuthenticatedSession } from "./middleware/auth-boundary.js";
import { allowBrowserOrigins, requireTrustedMutationOrigin } from "./middleware/browser-policy.js";
import { ApiError, errorHandler, notFound } from "./middleware/errors.js";
import { requestContext } from "./middleware/request-context.js";

interface Dependencies {
  logger: Logger;
  checkReadiness: () => Promise<DatabaseReadiness | boolean>;
  checkWorker?: (queue: WorkerQueue) => Promise<boolean>;
  auth?: Router;
  tenants?: Router;
  platform?: Router;
  webhooks?: Router;
  notificationWebhooks?: Router;
  trackingWebhooks?: Router;
  trustedProxies?: string[];
}

const emptyQuery = z.strictObject({});

function createReadinessProbe<T>(check: () => Promise<T>, unavailable: T) {
  let inFlight: Promise<T> | undefined;
  return async () => {
    inFlight ??= Promise.resolve().then(check).catch(() => unavailable).finally(() => { inFlight = undefined; });
    let timer: NodeJS.Timeout | undefined;
    try {
      const deadline = new Promise<T>((resolve) => { timer = setTimeout(resolve, 1500, unavailable); });
      return await Promise.race([inFlight, deadline]);
    } finally {
      clearTimeout(timer);
    }
  };
}

export function createApp(config: AppConfig, { logger, checkReadiness, checkWorker, auth, tenants, platform, webhooks, notificationWebhooks, trackingWebhooks, trustedProxies }: Dependencies) {
  const app = express();
  const router = express.Router();
  const ready = createReadinessProbe(checkReadiness, "offline");
  const workers = {
    general: createReadinessProbe(() => checkWorker?.("GENERAL") ?? Promise.resolve(false), false),
    tracking: createReadinessProbe(() => checkWorker?.("TRACKING") ?? Promise.resolve(false), false),
  };
  const workerQuery = z.strictObject({ queue: z.enum(["general", "tracking"]).default("general") });
  app.disable("x-powered-by");
  if (trustedProxies?.length) app.set("trust proxy", trustedProxies);
  app.use(requestContext(logger));
  app.use(helmet({ strictTransportSecurity: config.secureCookies ? undefined : false }));

  router.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });
  if (webhooks) router.use("/webhooks", webhooks);
  if (notificationWebhooks) router.use("/webhooks", notificationWebhooks);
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
    const status = await ready();
    if (status === "schema") {
      throw new ApiError(503, "SCHEMA_NOT_READY", "The required database schema is unavailable.");
    }
    if (status !== true && status !== "ready") {
      throw new ApiError(503, "DATABASE_UNAVAILABLE", "The database or required schema is unavailable.");
    }
    res.json({ data: { status: "ready" } });
  });
  router.get("/health/worker", async (req, res) => {
    const result = workerQuery.safeParse(req.query);
    if (!result.success) throw new ApiError(422, "VALIDATION_FAILED", "Choose an available worker queue.");
    if (!await workers[result.data.queue]()) {
      throw new ApiError(503, "WORKER_UNAVAILABLE", "Background processing is unavailable.");
    }
    res.json({ data: { status: "ready", queue: result.data.queue } });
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
