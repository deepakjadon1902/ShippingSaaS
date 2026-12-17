import { parseEnv } from "../src/config/env.js";
import { createDatabase } from "../src/database/client.js";
import { hashPassword } from "../src/modules/auth/security.js";
import { provisionPlatformRole } from "../src/modules/tenancy/platform.js";
import { cleanupBilling, paymentPendingBusiness } from "./razorpay-fixture.js";
import { cleanupOrders } from "./order-fixture.js";
import { browserCodes, cleanupCourier, createCourierFixture, readyOrders, seedCourier, trackingBrowserCodes } from "./courier-fixture.js";
import { claimJob } from "../src/modules/billing/jobs.js";
import { pollKey, runTrackingJob } from "../src/modules/tracking/sync.js";
import { labelJobKey, runLabelJob } from "../src/modules/labels/labels.js";
import { browserLabelCode, browserLabelVault } from "./label-browser-fixture.js";
import { emitNotification, runNotificationDispatch } from "../src/modules/notifications/service.js";

const [action, id] = process.argv.slice(2);
if (!id || !/^[0-9a-f-]{36}$/.test(id) ||
  !["prepare", "cleanup", "expire", "legacy-active", "billing", "order-viewer", "notifications-ready", "courier-ready", "tracking-ready", "tracking-run",
    "label-ready", "label-run"].includes(action ?? "")) {
  throw new Error("Use a valid test action and identifier.");
}
const config = parseEnv({ APP_ENV: "test", DATABASE_URL: process.env.TEST_DATABASE_URL }).database;
if (!config || !["127.0.0.1", "::1", "localhost"].includes(config.host) || !config.database.endsWith("_test")) {
  throw new Error("Use a dedicated loopback database ending in _test.");
}
const db = createDatabase(config);
const accounts = ["owner", "invitee", "super", "support"].map((role) => ({
  email: `${role}-${id}@example.test`, name: `${role[0]?.toUpperCase()}${role.slice(1)} Fixture`,
}));
try {
  if (action === "prepare" || action === "billing") {
    const passwordHash = await hashPassword("Local browser tenant fixture password");
    await db.user.createMany({ data: accounts.map((account) => ({ ...account, passwordHash, emailVerifiedAt: new Date() })) });
    const superAdmin = await db.user.findUniqueOrThrow({ where: { email: `super-${id}@example.test` } });
    const supportAdmin = await db.user.findUniqueOrThrow({ where: { email: `support-${id}@example.test` } });
    await provisionPlatformRole(db, superAdmin.id, "SUPER_ADMIN");
    await provisionPlatformRole(db, supportAdmin.id, "SUPPORT_ADMIN");
    if (action === "billing") {
      const owner = await db.user.findUniqueOrThrow({ where: { email: `owner-${id}@example.test` } });
      const { tenant } = await paymentPendingBusiness(db, id, owner.id);
      process.stdout.write(tenant.id);
    }
  } else if (action === "expire") {
    await db.userSession.updateMany({ where: { user: { email: `owner-${id}@example.test` } },
      data: { expiresAt: new Date(0) } });
  } else if (action === "legacy-active" || action === "order-viewer") {
    const tenantId = process.argv[4];
    if (!tenantId || !/^[0-9a-f-]{36}$/.test(tenantId)) throw new Error("Use the ID of a test tenant.");
    await db.$transaction(async (tx) => {
      const target = await tx.tenant.findFirst({ where: { id: tenantId, status: action === "legacy-active" ? "PENDING" : "ACTIVE", memberships: {
        some: { role: "OWNER", user: { email: `owner-${id}@example.test` } },
      } } });
      if (!target) throw new Error("Target must belong to this test fixture.");
      if (action === "legacy-active") {
        await tx.businessApplication.deleteMany({ where: { tenantId: target.id, revision: 0 } });
        await tx.tenant.update({ where: { id: target.id }, data: { status: "ACTIVE" } });
      } else {
        const invitee = await tx.user.findUniqueOrThrow({ where: { email: `invitee-${id}@example.test` } });
        await tx.tenantMembership.create({ data: { tenantId: target.id, userId: invitee.id, role: "VIEWER" } });
      }
    });
  } else if (action === "notifications-ready") {
    const tenantId = process.argv[4];
    if (!tenantId || !/^[0-9a-f-]{36}$/.test(tenantId)) throw new Error("Use the ID of a test tenant.");
    const owner = await db.tenantMembership.findFirstOrThrow({ where: { tenantId, role: "OWNER", tenant: { status: "ACTIVE" }, user: { email: `owner-${id}@example.test` } }, select: { userId: true } });
    const event = await db.$transaction((tx) => emitNotification(tx, {
      eventKey: `browser-notification:${id}:${tenantId}`,
      tenantId,
      category: "SHIPMENT",
      kind: "SHIPMENT_BOOKED",
      title: "Shipment booked",
      body: "Your browser fixture shipment is ready.",
      link: "/app/shipments",
      userIds: [owner.userId],
    }));
    const queued = await db.billingJob.findUniqueOrThrow({ where: { dedupeKey: `notification-event:${event.id}` } });
    const job = await claimJob(db, new Date(), queued.id, "NOTIFICATION_DISPATCH");
    if (!job || !(await runNotificationDispatch(db, job)).ok) throw new Error("The notification fixture job did not complete.");
  } else if (action === "courier-ready") {
    const tenantId = process.argv[4];
    if (!tenantId || !/^[0-9a-f-]{36}$/.test(tenantId) || process.env.COURIER_BROWSER_FIXTURE !== "1") throw new Error("Enable the loopback courier fixture first.");
    const owner = await db.tenantMembership.findFirst({ where: { tenantId, role: "OWNER", tenant: { status: "ACTIVE" },
      user: { email: `owner-${id}@example.test` } } });
    if (!owner) throw new Error("Target must belong to this courier test fixture.");
    const ready = await readyOrders(db, tenantId, owner.userId, ["WEB-SHIP-ONE", "WEB-SHIP-TIMEOUT"]);
    const [ok, timeout] = browserCodes;
    await seedCourier(db, tenantId, ok, "Local courier contract");
    await seedCourier(db, tenantId, timeout, "Local timeout contract");
    await seedCourier(db, tenantId, "phase8-browser-unverified", "Unverified courier fixture");
    const unassigned = await db.courierProvider.findUniqueOrThrow({ where: { code: "trackcourier" }, select: { id: true } });
    process.stdout.write(JSON.stringify({ ready, unassigned: unassigned.id }));
  } else if (action === "tracking-ready" || action === "tracking-run") {
    const target = process.argv[4];
    if (!target || !/^[0-9a-f-]{36}$/.test(target) || process.env.TRACKING_BROWSER_FIXTURE !== "1") {
      throw new Error("Enable the loopback tracking fixture first.");
    }
    const [verified, unverified] = trackingBrowserCodes;
    const members = { some: { role: "OWNER" as const, user: { email: `owner-${id}@example.test` } } };
    if (action === "tracking-ready") {
      const tenant = await db.tenant.findFirstOrThrow({ where: { id: target, status: "ACTIVE", memberships: members },
        select: { id: true, memberships: { where: members.some, select: { userId: true } } } });
      const [owner] = tenant.memberships;
      if (!owner) throw new Error("The test tenant requires an owner.");
      const orders = await readyOrders(db, tenant.id, owner.userId, ["WEB-TRACK-VERIFIED", "WEB-TRACK-UNVERIFIED"]);
      const tracked = await seedCourier(db, tenant.id, verified, "Local tracking contract", { tracking: true });
      const local = await seedCourier(db, tenant.id, unverified, "Local booking only");
      process.stdout.write(JSON.stringify({ orders, providers: [tracked.id, local.id] }));
    } else {
      const shipment = await db.shipment.findFirstOrThrow({ where: { id: target, provider: { code: verified },
        tenant: { memberships: members } }, select: { id: true } });
      const queued = await db.billingJob.findUniqueOrThrow({ where: { dedupeKey: pollKey(shipment.id) } });
      const job = await claimJob(db, new Date(), queued.id);
      const fixture = createCourierFixture(trackingBrowserCodes, [verified]);
      if (!job || !(await runTrackingJob(db, fixture.runtime, job)).ok) throw new Error("The tracking fixture job did not complete.");
    }
  } else if (action === "label-ready" || action === "label-run") {
    const target = process.argv[4];
    if (!target || !/^[0-9a-f-]{36}$/.test(target) || process.env.LABEL_BROWSER_FIXTURE !== "1") {
      throw new Error("Enable the isolated loopback label fixture first.");
    }
    const members = { some: { role: "OWNER" as const, user: { email: `owner-${id}@example.test` } } };
    if (action === "label-ready") {
      const tenant = await db.tenant.findFirstOrThrow({ where: { id: target, status: "ACTIVE", memberships: members },
        select: { id: true, memberships: { where: members.some, select: { userId: true } } } });
      const [owner] = tenant.memberships;
      if (!owner) throw new Error("The test tenant requires an owner.");
      const orders = await readyOrders(db, tenant.id, owner.userId, ["WEB-LABEL-ONE", "WEB-LABEL-TWO"]);
      const provider = await seedCourier(db, tenant.id, browserLabelCode, "Local print fixture carrier");
      process.stdout.write(JSON.stringify({ orders, provider: provider.id }));
    } else {
      const batch = await db.labelBatch.findFirstOrThrow({ where: { id: target, tenant: { memberships: members } },
        select: { items: { where: { label: { state: "PENDING", shipment: { provider: { code: browserLabelCode } } } },
          select: { labelId: true }, take: 20 } } });
      const { runtime: courier } = createCourierFixture([browserLabelCode]);
      for (const item of batch.items) {
        if (!item.labelId) continue;
        const queued = await db.billingJob.findUniqueOrThrow({ where: { dedupeKey: labelJobKey(item.labelId) } });
        const job = await claimJob(db, new Date(), queued.id);
        if (!job || !(await runLabelJob(db, { courier, vault: browserLabelVault() }, job)).ok) {
          throw new Error("The label fixture job did not complete.");
        }
      }
    }
  } else {
    const users = accounts.map(({ email }) => email);
    const identities = await db.user.findMany({ where: { email: { in: users } }, select: { id: true } });
    const tenants = await db.tenant.findMany({
      where: { memberships: { some: { user: { email: { in: users } }, role: "OWNER" } } }, select: { id: true },
    });
    const checkouts = await db.billingCheckout.findMany({ where: { tenantId: { in: tenants.map((tenant) => tenant.id) } },
      select: { id: true }, take: 100 });
    const notificationEvents = await db.notificationEvent.findMany({ where: { tenantId: { in: tenants.map((tenant) => tenant.id) } }, select: { id: true } });
    const notificationEmails = await db.notificationEmail.findMany({ where: { tenantId: { in: tenants.map((tenant) => tenant.id) } }, select: { id: true } });
    await db.notificationDeliveryEvent.deleteMany({ where: { emailId: { in: notificationEmails.map((row) => row.id) } } });
    await db.billingJob.deleteMany({ where: { OR: [
      { subjectId: { in: notificationEvents.map((row) => row.id) } },
      { subjectId: { in: notificationEmails.map((row) => row.id) } },
    ] } });
    await db.notificationEmail.deleteMany({ where: { id: { in: notificationEmails.map((row) => row.id) } } });
    await db.notification.deleteMany({ where: { eventId: { in: notificationEvents.map((row) => row.id) } } });
    await db.notificationPreference.deleteMany({ where: { tenantId: { in: tenants.map((tenant) => tenant.id) } } });
    await db.notificationEvent.deleteMany({ where: { id: { in: notificationEvents.map((row) => row.id) } } });
    const supportEvents = await db.notificationEvent.findMany({ where: { kind: "SUPPORT_CASE_UPDATE" }, select: { id: true } });
    if (supportEvents.length) {
      const supportEventIds = supportEvents.map((row) => row.id);
      await db.billingJob.deleteMany({ where: { subjectId: { in: supportEventIds } } });
      await db.notificationEvent.deleteMany({ where: { id: { in: supportEventIds } } });
    }
    const events = checkouts.length ? await db.billingWebhook.findMany({ where: { OR: checkouts.map((row) => ({
      providerEventId: { startsWith: `browser_${row.id}_` },
    })) }, select: { id: true }, take: 100 }) : [];
    await cleanupBilling(db, tenants.map((tenant) => tenant.id), events.map((row) => row.id));
    const courierProviders = await db.tenantCourierAssignment.findMany({ where: { tenantId: { in: tenants.map((tenant) => tenant.id) },
      provider: { OR: [{ code: { startsWith: "phase8-browser-" } }, { code: { in: [...trackingBrowserCodes, browserLabelCode] } }] } },
      select: { provider: { select: { code: true } } }, take: 10 });
    if (courierProviders.length) await cleanupCourier(db, tenants.map((tenant) => tenant.id), courierProviders.map((row) => row.provider.code));
    await cleanupOrders(db, tenants.map((tenant) => tenant.id));
    await db.platformAuditEvent.deleteMany({ where: { OR: [
      { tenantId: { in: tenants.map((tenant) => tenant.id) } },
      ...identities.map((user) => ({ detail: { path: "$.userId", equals: user.id } })),
    ] } });
    await db.tenant.deleteMany({ where: { memberships: { some: { user: { email: { in: users } }, role: "OWNER" } } } });
    await db.courierProvider.deleteMany({ where: { code: `browser-${id.slice(0, 8)}` } });
    await db.onboardingPlan.deleteMany({ where: { code: `bill-${id.slice(0, 24)}` } });
    await db.courierProvider.deleteMany({ where: { code: `bill-${id.slice(0, 24)}` } });
    await db.authenticationAuditEvent.deleteMany({ where: { user: { email: { in: users } } } });
    await db.user.deleteMany({ where: { email: { in: users } } });
  }
} finally {
  await db.$disconnect();
}
