import { hashPassword } from "../src/modules/auth/security.js";
import { createDatabase } from "../src/database/client.js";
import { cleanupDashboard, seedDashboard } from "./dashboard-fixture.js";
import { billingTestDatabase } from "./razorpay-fixture.js";

const [action, run] = process.argv.slice(2);
if ((action !== "prepare" && action !== "cleanup") || !run || !/^[0-9a-f-]{36}$/.test(run)) throw new Error("Use a valid local dashboard fixture action.");
const db = createDatabase(billingTestDatabase(process.env.TEST_DATABASE_URL));
const tag = run.slice(0, 8);
const email = `dashboard-${run}@example.test`;
try {
  if (action === "prepare") {
    const user = await db.user.create({ data: { email, name: "Dashboard Browser Fixture", emailVerifiedAt: new Date(),
      passwordHash: await hashPassword("Isolated dashboard browser fixture password") } });
    const active = await db.tenant.create({ data: { name: "Dashboard North Fixture", status: "ACTIVE",
      memberships: { create: { userId: user.id, role: "OWNER" } } } });
    const empty = await db.tenant.create({ data: { name: "Dashboard Empty Fixture", status: "ACTIVE",
      memberships: { create: { userId: user.id, role: "VIEWER" } } } });
    const seeded = await seedDashboard(db, active.id, user.id, tag);
    process.stdout.write(JSON.stringify({ active: active.id, empty: empty.id, from: seeded.range.from, orderId: seeded.order }));
  } else {
    const user = await db.user.findUnique({ where: { email }, select: { id: true, tenantMemberships: { select: { tenantId: true } } } });
    if (user) {
      await cleanupDashboard(db, user.tenantMemberships.map(({ tenantId }) => tenantId), [tag]);
      await db.user.delete({ where: { id: user.id } });
    }
  }
} finally { await db.$disconnect(); }
