import "dotenv/config";
import { createApp } from "./app.js";
import { parseAuthEnv } from "./config/auth-env.js";
import { ConfigurationError, parseEnv } from "./config/env.js";
import { createLogger } from "./config/logger.js";
import { checkDatabaseReadiness, createDatabase } from "./database/client.js";
import { isWorkerAvailable } from "./database/worker-readiness.js";
import { createAuthRouter } from "./modules/auth/router.js";
import { resolveSession } from "./modules/auth/session-middleware.js";
import { Sessions } from "./modules/auth/sessions.js";
import { createCashfree, parseCashfreeEnv } from "./modules/billing/cashfree.js";
import { createWebhookRouter } from "./modules/billing/webhooks.js";
import { ordersEnv } from "./modules/orders/workbook-safety.js";
import { courierRuntime } from "./modules/shipments/credentials.js";
import { courierRegistry } from "./modules/shipments/registry.js";
import { createPlatformRouter } from "./modules/tenancy/platform.js";
import { createTenantRouter } from "./modules/tenancy/router.js";
import { TenantScope } from "./modules/tenancy/scope.js";
import { createTrackingWebhooks } from "./modules/tracking/webhooks.js";
import { createNotificationWebhookRouter } from "./modules/notifications/webhooks.js";
import { labelVault } from "./modules/labels/storage.js";
import { documentVault } from "./modules/documents/storage.js";
import { imageKitFromEnv } from "./modules/media/imagekit.js";

try {
  const config = parseEnv(process.env);
  const authConfig = parseAuthEnv(process.env, config);
  const logger = createLogger(config);
  const cashfreeConfig = parseCashfreeEnv(process.env, config.environment);
  if (!cashfreeConfig && ["CASHFREE_MODE", "CASHFREE_ENVIRONMENT", "CASHFREE_CLIENT_ID", "CASHFREE_APP_ID",
    "CASHFREE_CLIENT_SECRET", "CASHFREE_SECRET_KEY", "CASHFREE_WEBHOOK_SECRET", "CASHFREE_RETURN_URL",
    "CASHFREE_LIVE_ENABLED"].some((name) => Boolean(process.env[name]))) {
    logger.warn("Cashfree billing is disabled because its environment configuration is incomplete or incompatible.");
  }
  const gateway = createCashfree(cashfreeConfig);
  const importLimits = ordersEnv(process.env);
  const courierConfig = courierRegistry(config.environment === "production" ? "LIVE" : "SANDBOX", process.env);
  const courier = courierRuntime(courierConfig.registry, config.environment, process.env, logger, courierConfig.platformSecrets);
  const labelStorage = labelVault(process.env);
  const documentStorage = documentVault(process.env);
  const imagekit = imageKitFromEnv(process.env);
  const database = config.database ? createDatabase(config.database) : undefined;
  const auth = database ? createAuthRouter({ database, config: authConfig, logger }) : undefined;
  const scope = database ? new TenantScope(database, new Sessions(database, authConfig)) : undefined;
  const session = scope ? resolveSession(scope.sessions, config.secureCookies) : undefined;
  const server = createApp(config, { logger, auth, checkReadiness: checkDatabaseReadiness(database),
    checkWorker: (queue) => isWorkerAvailable(database, queue),
    tenants: scope && session ? createTenantRouter(scope, session, gateway, importLimits, courier, labelStorage, documentStorage, imagekit, config.freeCheckoutsEnabled) : undefined,
    platform: scope && session ? createPlatformRouter(scope, session, courier, labelStorage, documentStorage) : undefined,
    webhooks: database ? createWebhookRouter(database, gateway) : undefined,
    notificationWebhooks: database ? createNotificationWebhookRouter(database, process.env.NOTIFICATION_WEBHOOK_SECRET) : undefined,
    trackingWebhooks: database ? createTrackingWebhooks(database, courier) : undefined,
    trustedProxies: authConfig.trustedProxies })
    .listen(config.port, config.host, () => {
      logger.info({ port: config.port }, "Shipping API listening");
    });
  server.requestTimeout = 30_000;
  server.headersTimeout = 10_000;
  server.timeout = 35_000;

  let shuttingDown = false;
  function shutdown(exitCode: number) {
    if (shuttingDown) return;
    shuttingDown = true;
    process.exitCode = exitCode;
    const deadline = setTimeout(() => {
      logger.error("Graceful shutdown deadline exceeded");
      process.exit(1);
    }, 8_000);
    deadline.unref();

    server.close(() => {
      void Promise.resolve(database?.$disconnect()).catch(() => {
        process.exitCode = 1;
        logger.error("Database pool shutdown failed");
      }).finally(() => {
        clearTimeout(deadline);
        logger.info("Shipping API stopped");
      });
    });
  }

  process.once("SIGINT", () => shutdown(0));
  process.once("SIGTERM", () => shutdown(0));
  server.on("error", () => {
    logger.error("HTTP listener could not start or continue");
    shutdown(1);
  });
} catch (error) {
  console.error(error instanceof ConfigurationError ? error.message : "API startup failed.");
  process.exitCode = 1;
}
