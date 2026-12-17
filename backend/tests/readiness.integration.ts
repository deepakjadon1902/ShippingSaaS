import { strict as assert } from "node:assert";
import { execFile } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import { promisify } from "node:util";
import { checkDatabaseReadiness, createDatabase } from "../src/database/client.js";
import { isWorkerAvailable, recordWorkerCompletion } from "../src/database/worker-readiness.js";
import { billingTestDatabase } from "./razorpay-fixture.js";

const execute = promisify(execFile);
const env = (source: NodeJS.ProcessEnv) => ({
  ...source,
  APP_ENV: "test",
  NODE_ENV: "test",
  DATABASE_URL: source.TEST_DATABASE_URL,
  RAZORPAY_MODE: "", RAZORPAY_KEY_ID: "", RAZORPAY_KEY_SECRET: "", RAZORPAY_WEBHOOK_SECRET: "",
  RAZORPAY_PREVIOUS_WEBHOOK_SECRET: "", RAZORPAY_ACCOUNT_ID: "", RAZORPAY_LIVE_ENABLED: "false",
  COURIER_ENCRYPTION_KEY_ID: "", COURIER_ENCRYPTION_KEY: "", COURIER_PREVIOUS_KEY_ID: "", COURIER_PREVIOUS_KEY: "",
  LABEL_ENCRYPTION_KEY_ID: "", LABEL_ENCRYPTION_KEY: "", LABEL_PREVIOUS_KEY_ID: "", LABEL_PREVIOUS_KEY: "",
  DOTENV_CONFIG_PATH: ".env.example", LOG_LEVEL: "info",
});

test("compiled hosted API fails closed on missing or invalid startup configuration", async () => {
  const source = env(process.env);
  const candidate = (authSecret?: string) => ({ ...source, APP_ENV: "production", NODE_ENV: "production",
    DATABASE_URL: "mysql://fixture:placeholder@127.0.0.1:1/isolated_unreachable_test",
    ALLOWED_ORIGINS: "https://shipping.example.test", AUTH_SECRET: authSecret ?? "",
  });
  for (const secret of [undefined, "startup-fixture-do-not-echo"]) {
    await assert.rejects(execute(process.execPath, ["dist/server.js"], { env: candidate(secret), timeout: 45_000 }),
      (err: Error & { code?: number; stderr?: string }) => err.code === 1 && !!err.stderr &&
        /AUTH_SECRET/.test(err.stderr) && !err.stderr.includes("fixture-do-not-echo"));
  }
});

test("finite compiled worker selects queues and records fresh MariaDB completions under concurrent invocation", async (t) => {
  const db = createDatabase(billingTestDatabase(process.env.TEST_DATABASE_URL));
  const tenant = await db.tenant.create({ data: { name: "Isolated worker readiness fixture", status: "ACTIVE" } });
  const general = randomUUID();
  const tracking = randomUUID();
  t.after(async () => {
    try {
      await db.billingJob.deleteMany({ where: { id: { in: [general, tracking] } } });
      await db.tenant.delete({ where: { id: tenant.id } });
    } finally { await db.$disconnect(); }
  });
  assert.equal(await checkDatabaseReadiness(db)(), "ready");
  await db.billingJob.createMany({ data: [
    { id: general, kind: "LIFECYCLE", subjectId: tenant.id, dedupeKey: `phase11:${general}`, runAt: new Date(0) },
    { id: tracking, kind: "TRACKING_POLL", subjectId: randomUUID(), dedupeKey: `phase11:${tracking}`, runAt: new Date(0) },
  ] });
  const source = { ...env(process.env), LABEL_ENCRYPTION_KEY_ID: "isolated-test", LABEL_ENCRYPTION_KEY: randomBytes(32).toString("hex") };
  const run = (queue: "general" | "tracking") => execute(process.execPath, ["dist/scripts/process-billing.js", `--queue=${queue}`],
    { env: source, timeout: 90_000 });
  const workers = await Promise.all([run("general"), run("general")]);
  assert.ok(workers.every(({ stdout }) => stdout.includes("Background processor completed")));
  const processed = workers.map(({ stdout }) => stdout.split("\n").filter(Boolean).map((line) => JSON.parse(line) as { processed?: number })
    .find((line) => typeof line.processed === "number")?.processed);
  assert.deepEqual(processed.sort(), [0, 1]);
  const state = async (id: string) => (await db.billingJob.findUniqueOrThrow({ where: { id } })).state;
  assert.equal(await state(general), "DONE");
  assert.equal(await state(tracking), "QUEUED");
  assert.equal(await isWorkerAvailable(db, "GENERAL"), true);
  assert.match((await run("tracking")).stdout, /Background processor completed/);
  assert.equal(await state(tracking), "DONE");
  assert.equal(await isWorkerAvailable(db, "TRACKING"), true);
  const now = new Date();
  await recordWorkerCompletion(db, "GENERAL", new Date(0));
  assert.equal(await isWorkerAvailable(db, "GENERAL", now), true);
  assert.equal(await isWorkerAvailable(db, "GENERAL", new Date(now.valueOf() + 16 * 60_000)), false);
  assert.equal(await isWorkerAvailable(db, "TRACKING", new Date(now.valueOf() + 17 * 60 * 60_000)), false);
});
