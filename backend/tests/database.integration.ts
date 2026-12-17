import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { parseEnv } from "../src/config/env.js";
import { checkSchemaBaseline, createDatabase } from "../src/database/client.js";

test("MariaDB enforces the migrated baseline, transactions and real foreign keys", async (t) => {
  const config = parseEnv({ APP_ENV: "test", DATABASE_URL: process.env.TEST_DATABASE_URL });
  const settings = config.database;
  assert.ok(settings && ["127.0.0.1", "::1", "localhost"].includes(settings.host) && settings.database.endsWith("_test"),
    "Use TEST_DATABASE_URL for a dedicated loopback database ending in _test.");
  const database = createDatabase(settings);
  t.after(() => database.$disconnect());

  const versions = await database.$queryRaw<{ version: string }[]>`SELECT VERSION() AS version`;
  assert.match(versions[0]?.version ?? "", /MariaDB/i);
  assert.equal(await checkSchemaBaseline(database)(), true, "Run the Prisma migration before this test.");
  t.diagnostic(`Database: ${versions[0]?.version}`);

  const tenantId = randomUUID();
  const userId = randomUUID();
  const rollback = new Error("rollback fixture");
  await assert.rejects(database.$transaction(async (tx) => {
    await tx.tenant.create({ data: { id: tenantId, name: "Local database constraint fixture" } });
    await tx.user.create({ data: { id: userId, name: "Fixture user", email: `${userId}@example.test` } });
    await tx.tenantMembership.create({ data: { tenantId, userId, role: "OWNER" } });
    const membership = await tx.tenantMembership.findUnique({ where: { tenantId_userId: { tenantId, userId } } });
    assert.equal(membership?.role, "OWNER");
    await assert.rejects(tx.tenantMembership.create({ data: { tenantId: randomUUID(), userId, role: "VIEWER" } }),
      /foreign key constraint/i);
    throw rollback;
  }), (error) => error === rollback);
  assert.equal(await database.tenant.findUnique({ where: { id: tenantId } }), null);
  assert.equal(await database.user.findUnique({ where: { id: userId } }), null);
});
