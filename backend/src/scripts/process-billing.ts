import "dotenv/config";
import { ConfigurationError, parseEnv } from "../config/env.js";
import { parseAuthEnv } from "../config/auth-env.js";
import { createLogger } from "../config/logger.js";
import type { Prisma } from "../generated/prisma/client.js";
import { checkSchemaBaseline, createDatabase } from "../database/client.js";
import { recordWorkerCompletion } from "../database/worker-readiness.js";
import { claimJob, failJob, runBillingJob, validateJobPayload } from "../modules/billing/jobs.js";
import { ApiError } from "../middleware/errors.js";
import { createCashfree, parseCashfreeEnv } from "../modules/billing/cashfree.js";
import { runOrderImportJob } from "../modules/orders/imports.js";
import { runCourierMaintenance } from "../modules/shipments/admin.js";
import { courierRuntime } from "../modules/shipments/credentials.js";
import { runCourierOperation } from "../modules/shipments/operations.js";
import { courierRegistry } from "../modules/shipments/registry.js";
import { discoverTracking, runTrackingJob } from "../modules/tracking/sync.js";
import { purgeExpiredLabels, runLabelJob, settleDeadLabelJobs } from "../modules/labels/labels.js";
import { labelVault } from "../modules/labels/storage.js";
import { expireFinancialImport, runFinancialImportJob } from "../modules/financial/imports.js";
import { runFinancialReconciliationJob } from "../modules/financial/reconciliation.js";
import { createResendSender, runEmailDeliveryJob, runNotificationDispatch } from "../modules/notifications/service.js";
import { enqueueDueSchedules, runTrackingSweep } from "../modules/automation/schedules.js";

async function run() {
  const args = process.argv.slice(2);
  const queue = args[0] === "--queue=general" ? "general" : args[0] === "--queue=tracking" ? "tracking"
    : args[0] === "--queue=communications" ? "communications" : "all";
  if (args.length && (args.length !== 1 || queue === "all")) throw new ConfigurationError("Use --queue=general, --queue=tracking, or --queue=communications.");
  const config = parseEnv(process.env);
  if (!config.database) throw new ConfigurationError("The background processor requires a database configuration.");
  const logger = createLogger(config);
  const notificationSender = createResendSender(parseAuthEnv(process.env, config).mail);
  const gateway = createCashfree(parseCashfreeEnv(process.env, config.environment));
  const courierConfig = courierRegistry(config.environment === "production" ? "LIVE" : "SANDBOX", process.env);
  const courier = courierRuntime(courierConfig.registry, config.environment, process.env, logger, courierConfig.platformSecrets);
  const labels = { courier, vault: labelVault(process.env) };
  const db = createDatabase(config.database);
  const workerId = process.env.WORKER_ID?.trim() || `worker-${process.pid}`;
  let stopping = false;
  const stop = () => { stopping = true; };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
  const watchdog = setTimeout(() => {
    logger.error({ queue }, "Background processor exceeded its shutdown deadline");
    process.exit(1);
  }, 75_000);
  watchdog.unref();
  try {
    if (!await checkSchemaBaseline(db)()) throw new ConfigurationError("The background processor requires the current schema.");
    const deadline = Date.now() + 45_000;
    if (queue !== "tracking" && queue !== "communications") {
      if (!stopping) await purgeExpiredLabels(db, deadline);
      if (!stopping) await settleDeadLabelJobs(db, deadline);
    }
    if ((queue === "tracking" || queue === "all") && !stopping) {
      await enqueueDueSchedules(db, new Date(), 4);
      await discoverTracking(db, courier, deadline);
    }
    const kind: Prisma.BillingJobWhereInput["kind"] = queue === "tracking" ? { in: ["TRACKING_POLL", "TRACKING_SWEEP"] }
      : queue === "general" ? { not: "TRACKING_POLL", notIn: ["NOTIFICATION_DISPATCH", "EMAIL_DELIVERY", "EMAIL_STALE"] }
      : queue === "communications" ? { in: ["NOTIFICATION_DISPATCH", "EMAIL_DELIVERY", "EMAIL_STALE"] } : undefined;
    let processed = 0;
    let failed = 0;
    for (; !stopping && processed < 20 && Date.now() < deadline; processed++) {
      const job = await claimJob(db, new Date(), undefined, kind, workerId);
      if (!job) break;
      let result: { ok: boolean; code?: string };
      try {
        validateJobPayload(job);
        result = await (() => {
          switch (job.kind) {
            case "ORDER_IMPORT": return runOrderImportJob(db, job);
            case "COURIER_OPERATION": return runCourierOperation(db, courier, job);
            case "COURIER_QUOTE":
            case "COURIER_HEALTH": return runCourierMaintenance(db, courier, job);
            case "TRACKING_POLL":
            case "TRACKING_WEBHOOK": return runTrackingJob(db, courier, job).catch(async () => ({
              ok: false as const, code: await failJob(db, job, new ApiError(503, "TRACKING_JOB_ERROR", "Tracking job processing failed.")),
            }));
            case "TRACKING_SWEEP": return runTrackingSweep(db, courier, job, deadline);
            case "LABEL_GENERATE": return runLabelJob(db, labels, job).catch(async () => ({
              ok: false as const, code: await failJob(db, job, new ApiError(503, "LABEL_JOB_ERROR", "Label job processing failed.")),
            }));
            case "FINANCIAL_IMPORT": return runFinancialImportJob(db, job);
            case "FINANCIAL_RECONCILIATION": return runFinancialReconciliationJob(db, job);
            case "FINANCIAL_STALE": return expireFinancialImport(db, job);
            case "NOTIFICATION_DISPATCH": return runNotificationDispatch(db, job);
            case "EMAIL_DELIVERY": return runEmailDeliveryJob(db, job, notificationSender);
            case "EMAIL_STALE": return runEmailDeliveryJob(db, job, notificationSender);
            default: return runBillingJob(db, gateway, job);
          }
        })();
      } catch (error) {
        result = { ok: false, code: await failJob(db, job, error) };
      }
      if (!result.ok) {
        failed++;
        logger.warn({ jobId: job.id, code: result.code }, "Background job did not complete");
      }
    }
    if (stopping) {
      logger.warn({ queue, processed, failed }, "Background processor stopped before completion");
      process.exitCode = 1;
      return;
    }
    if (queue === "general" || queue === "all") await recordWorkerCompletion(db, "GENERAL");
    if (queue === "tracking" || queue === "all") await recordWorkerCompletion(db, "TRACKING");
    logger.info({ queue, processed, failed, limitReached: processed === 20 || Date.now() >= deadline }, "Background processor completed");
  } finally {
    try { await db.$disconnect(); } finally {
      clearTimeout(watchdog);
      process.removeListener("SIGTERM", stop);
      process.removeListener("SIGINT", stop);
    }
  }
}

run().catch((error: unknown) => {
  console.error(error instanceof ConfigurationError ? error.message : "The background processor could not run.");
  process.exitCode = 1;
});
