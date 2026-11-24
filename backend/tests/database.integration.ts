import { strict as assert } from "node:assert";
import { test } from "node:test";
import { parseEnv } from "../src/config/env.js";
import { checkSchemaBaseline, createDatabase } from "../src/database/client.js";

test("MariaDB enforces the migrated baseline, transactions and real foreign keys", async (t) => {
  const config = parseEnv({ APP_ENV: "test", DATABASE_URL: process.env.TEST_DATABASE_URL });
  const settings = config.database;
  assert.ok(settings && ["127.0.0.1", "::1", "localhost"].includes(settings.host) && settings.database.endsWith("_test"),
    "Use TEST_DATABASE_URL for a dedicated loopback database ending in _test.");
  const database = createDatabase(settings);
  let parentCreated = false;
  let childCreated = false;
  t.after(async () => {
    try {
      if (childCreated) await database.$executeRaw`DROP TABLE phase1_child_fixture`;
      if (parentCreated) await database.$executeRaw`DROP TABLE phase1_parent_fixture`;
    } finally {
      await database.$disconnect();
    }
  });

  const versions = await database.$queryRaw<{ version: string }[]>`SELECT VERSION() AS version`;
  assert.match(versions[0]?.version ?? "", /MariaDB/i);
  assert.equal(await checkSchemaBaseline(database)(), true, "Run the Prisma migration before this test.");
  t.diagnostic(`Database: ${versions[0]?.version}`);

  await database.$executeRaw`CREATE TABLE phase1_parent_fixture (id INT PRIMARY KEY) ENGINE=InnoDB`;
  parentCreated = true;
  await database.$executeRaw`CREATE TABLE phase1_child_fixture (
    id INT PRIMARY KEY, parent_id INT NOT NULL,
    FOREIGN KEY (parent_id) REFERENCES phase1_parent_fixture(id) ON DELETE RESTRICT
  ) ENGINE=InnoDB`;
  childCreated = true;

  await database.$transaction(async (transaction) => {
    await transaction.$executeRaw`INSERT INTO phase1_parent_fixture (id) VALUES (1)`;
    await transaction.$executeRaw`INSERT INTO phase1_child_fixture (id, parent_id) VALUES (1, 1)`;
  });
  const committed = await database.$queryRaw<{ id: number }[]>`SELECT id FROM phase1_child_fixture`;
  assert.deepEqual(committed, [{ id: 1 }]);

  await assert.rejects(database.$transaction(async (transaction) => {
    await transaction.$executeRaw`INSERT INTO phase1_parent_fixture (id) VALUES (2)`;
    throw new Error("force rollback");
  }), /force rollback/);
  assert.deepEqual(await database.$queryRaw`SELECT id FROM phase1_parent_fixture WHERE id = 2`, []);

  await assert.rejects(
    database.$executeRaw`INSERT INTO phase1_child_fixture (id, parent_id) VALUES (2, 999)`,
    /foreign key constraint/i,
  );
  await assert.rejects(database.$executeRaw`DELETE FROM phase1_parent_fixture WHERE id = 1`, /foreign key constraint/i);
});
