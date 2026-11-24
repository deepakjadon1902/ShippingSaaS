import "dotenv/config";
import { ConfigurationError, parseEnv } from "../config/env.js";
import { createLogger } from "../config/logger.js";
import { checkSchemaBaseline, createDatabase } from "../database/client.js";
import { claimJob, failJob, runBillingJob } from "../modules/billing/jobs.js";
import { ApiError } from "../middleware/errors.js";
import { createRazorpay, parseRazorpayEnv } from "../modules/billing/razorpay.js";
import { runOrderImportJob } from "../modules/orders/imports.js";
import { runCourierMaintenance } from "../modules/shipments/admin.js";
import { courierRuntime } from "../modules/shipments/credentials.js";
import { runCourierOperation } from "../modules/shipments/operations.js";
import { verifiedAdapters } from "../modules/shipments/providers.js";
import { discoverTracking, runTrackingJob } from "../modules/tracking/sync.js";
import { purgeExpiredLabels, runLabelJob, settleDeadLabelJobs } from "../modules/labels/labels.js";
import { labelVault } from "../modules/labels/storage.js";

async function run() {
  const config = parseEnv(process.env);
  if (!config.database) throw new ConfigurationError("The billing processor requires a database configuration.");
  const logger = createLogger(config);
  const gateway = createRazorpay(parseRazorpayEnv(process.env, config.environment));
  const courier = courierRuntime(verifiedAdapters, config.environment, process.env);
  const labels = { courier, vault: labelVault(process.env) };
  const db = createDatabase(config.database);
  try {
    if (!await checkSchemaBaseline(db)()) throw new ConfigurationError("The billing database migration is required.");
    const deadline = Date.now() + 45_000;
    await purgeExpiredLabels(db, deadline);
    await settleDeadLabelJobs(db, deadline);
    await discoverTracking(db, courier, deadline);
    for (let count = 0; count < 20 && Date.now() < deadline; count++) {
      const job = await claimJob(db, new Date());
      if (!job) break;
      const result = await (() => {
        switch (job.kind) {
          case "ORDER_IMPORT": return runOrderImportJob(db, job);
          case "COURIER_OPERATION": return runCourierOperation(db, courier, job);
          case "COURIER_QUOTE":
          case "COURIER_HEALTH": return runCourierMaintenance(db, courier, job);
          case "TRACKING_POLL":
          case "TRACKING_WEBHOOK": return runTrackingJob(db, courier, job).catch(async () => ({
            ok: false as const, code: await failJob(db, job, new ApiError(503, "TRACKING_JOB_ERROR", "Tracking job processing failed.")),
          }));
          case "LABEL_GENERATE": return runLabelJob(db, labels, job).catch(async () => ({
            ok: false as const, code: await failJob(db, job, new ApiError(503, "LABEL_JOB_ERROR", "Label job processing failed.")),
          }));
          default: return runBillingJob(db, gateway, job);
        }
      })();
      if (!result.ok) logger.warn({ jobId: job.id, code: result.code }, "Background job did not complete");
    }
  } finally {
    await db.$disconnect();
  }
}

run().catch((error: unknown) => {
  console.error(error instanceof ConfigurationError ? error.message : "The billing processor could not run.");
  process.exitCode = 1;
});
