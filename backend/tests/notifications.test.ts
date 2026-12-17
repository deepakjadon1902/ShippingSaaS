import { strict as assert } from "node:assert";
import { createHmac, randomUUID } from "node:crypto";
import { test } from "node:test";
import { createDatabase } from "../src/database/client.js";
import { parseEnv } from "../src/config/env.js";
import { claimJob } from "../src/modules/billing/jobs.js";
import { applyDeliveryEvent, emitNotification, listNotifications, markRead, runEmailDeliveryJob, runNotificationDispatch, setPreference, verifyWebhookSignature } from "../src/modules/notifications/service.js";
import { renderTemplate } from "../src/modules/notifications/templates.js";

test("Phase 17 notifications persist outbox, tenant scope, preferences and delivery evidence", async (t) => {
  const url = process.env.TEST_DATABASE_URL;
  assert.ok(url, "Use TEST_DATABASE_URL for notification integration tests.");
  const database = parseEnv({ APP_ENV: "test", DATABASE_URL: url }).database;
  assert.ok(database);
  const db = createDatabase(database);
  const tenantId = randomUUID();
  const otherTenantId = randomUUID();
  const userId = randomUUID();
  const secondUserId = randomUUID();
  const otherUserId = randomUUID();
  const eventKeys: string[] = [];
  t.after(async () => {
    await db.notificationDeliveryEvent.deleteMany({ where: { email: { event: { eventKey: { in: eventKeys } } } } });
    await db.notificationEmail.deleteMany({ where: { event: { eventKey: { in: eventKeys } } } });
    await db.notification.deleteMany({ where: { event: { eventKey: { in: eventKeys } } } });
    await db.notificationPreference.deleteMany({ where: { userId: { in: [userId, secondUserId, otherUserId] } } });
    await db.notificationEvent.deleteMany({ where: { eventKey: { in: eventKeys } } });
    await db.billingJob.deleteMany({ where: { dedupeKey: { startsWith: "notification-" } } });
    await db.tenantMembership.deleteMany({ where: { tenantId: { in: [tenantId, otherTenantId] } } });
    await db.tenant.deleteMany({ where: { id: { in: [tenantId, otherTenantId] } } });
    await db.user.deleteMany({ where: { id: { in: [userId, secondUserId, otherUserId] } } });
    await db.$disconnect();
  });
  await db.tenant.createMany({ data: [{ id: tenantId, name: "Notifications fixture", status: "ACTIVE" }, { id: otherTenantId, name: "Other notifications fixture", status: "ACTIVE" }] });
  await db.user.createMany({ data: [{ id: userId, email: `${userId}@example.test`, name: "Notification owner", emailVerifiedAt: new Date() },
    { id: secondUserId, email: `${secondUserId}@example.test`, name: "Notification manager", emailVerifiedAt: new Date() },
    { id: otherUserId, email: `${otherUserId}@example.test`, name: "Other notification user", emailVerifiedAt: new Date() }] });
  await db.tenantMembership.createMany({ data: [{ tenantId, userId, role: "OWNER" }, { tenantId, userId: secondUserId, role: "MANAGER" }, { tenantId: otherTenantId, userId: otherUserId, role: "OWNER" }] });

  const eventKey = `shipment-booked:${randomUUID()}`;
  eventKeys.push(eventKey);
  const event = await db.$transaction((tx) => emitNotification(tx, { eventKey, tenantId, category: "SHIPMENT", kind: "SHIPMENT_BOOKED",
    title: "Shipment booked", body: "A shipment was booked by the courier.", link: "/app/shipments", email: { templateKey: "general", values: {} } }));
  const replay = await db.$transaction((tx) => emitNotification(tx, { eventKey, tenantId, category: "SHIPMENT", kind: "SHIPMENT_BOOKED",
    title: "Different title", body: "This replay must not duplicate.", link: "/app/shipments", email: { templateKey: "general", values: {} } }));
  assert.equal(replay.id, event.id);
  const eventJob = await db.billingJob.findUniqueOrThrow({ where: { dedupeKey: `notification-event:${event.id}` } });
  const job = await claimJob(db, new Date(), eventJob.id, "NOTIFICATION_DISPATCH");
  assert.ok(job);
  assert.deepEqual(await runNotificationDispatch(db, job), { ok: true });
  await t.test("outbox dispatch creates one tenant-scoped in-app and email record per member", async () => {
    assert.equal(await db.notification.count({ where: { eventId: event.id } }), 2);
    assert.equal(await db.notificationEmail.count({ where: { eventId: event.id } }), 2);
  });
  await t.test("replayed event key does not create duplicate notifications", async () => {
    assert.equal(await db.notificationEvent.count({ where: { eventKey } }), 1);
    assert.equal(await db.notification.count({ where: { eventId: event.id, userId } }), 1);
  });

  await setPreference(db, secondUserId, tenantId, "SHIPMENT", true, false);
  const preferenceEventKey = `shipment-delivered:${randomUUID()}`;
  eventKeys.push(preferenceEventKey);
  const preferenceEvent = await db.$transaction((tx) => emitNotification(tx, { eventKey: preferenceEventKey, tenantId, category: "SHIPMENT", kind: "SHIPMENT_DELIVERED",
    title: "Shipment delivered", body: "The courier marked the shipment delivered.", email: { templateKey: "general", values: {} } }));
  const preferenceJobRow = await db.billingJob.findUniqueOrThrow({ where: { dedupeKey: `notification-event:${preferenceEvent.id}` } });
  const preferenceJob = await claimJob(db, new Date(), preferenceJobRow.id, "NOTIFICATION_DISPATCH");
  assert.ok(preferenceJob);
  await runNotificationDispatch(db, preferenceJob);
  await t.test("optional email preferences are enforced without suppressing in-app alerts", async () => {
    assert.equal(await db.notification.count({ where: { eventId: preferenceEvent.id } }), 2);
    assert.equal(await db.notificationEmail.count({ where: { eventId: preferenceEvent.id } }), 1);
  });
  await assert.rejects(setPreference(db, userId, tenantId, "SECURITY", false, false), /cannot be disabled/i);

  const notification = await db.notification.findFirstOrThrow({ where: { eventId: event.id, userId } });
  assert.equal((await listNotifications(db, userId, tenantId)).items.length, 2);
  assert.equal((await listNotifications(db, userId, otherTenantId)).items.length, 0);
  assert.equal((await markRead(db, userId, otherTenantId, notification.id)).count, 0);
  assert.equal((await markRead(db, userId, tenantId, notification.id)).count, 1);
  await t.test("read transitions and tenant isolation are server-enforced", async () => {
    assert.ok((await db.notification.findUniqueOrThrow({ where: { id: notification.id } })).readAt);
  });

  const email = await db.notificationEmail.findFirstOrThrow({ where: { eventId: event.id, userId } });
  const emailJobRow = await db.billingJob.findFirstOrThrow({ where: { kind: "EMAIL_DELIVERY", subjectId: email.id } });
  const emailJob = await claimJob(db, new Date(), emailJobRow.id, "EMAIL_DELIVERY");
  assert.ok(emailJob);
  await runEmailDeliveryJob(db, emailJob, async () => ({ state: "SENT" as const, providerMessageId: "provider-message-1" }));
  await applyDeliveryEvent(db, { providerEventId: "delivery-1", providerMessageId: "provider-message-1", state: "DELIVERED", occurredAt: new Date() });
  await applyDeliveryEvent(db, { providerEventId: "delivery-older", providerMessageId: "provider-message-1", state: "SENT", occurredAt: new Date(0) });
  await t.test("provider acceptance stays sent until a delivery event and stale events cannot regress it", async () => {
    const current = await db.notificationEmail.findUniqueOrThrow({ where: { id: email.id } });
    assert.equal(current.state, "DELIVERED");
    assert.equal(current.providerMessageId, "provider-message-1");
    const body = JSON.stringify({ providerMessageId: "provider-message-1", state: "DELIVERED" });
    const signature = createHmac("sha256", "phase17-secret").update(body).digest("hex");
    assert.equal(verifyWebhookSignature(body, signature, "phase17-secret"), true);
    assert.equal(verifyWebhookSignature(body, `${signature.slice(0, -1)}0`, "phase17-secret"), false);
  });
  await t.test("template rendering escapes user-controlled values", () => {
    const rendered = renderTemplate("general", { title: "<script>", body: "<b>safe text</b>" });
    assert.doesNotMatch(rendered.html, /<script>|<b>/);
  });
  const rollbackKey = `rollback:${randomUUID()}`;
  await assert.rejects(db.$transaction(async (tx) => {
    await emitNotification(tx, { eventKey: rollbackKey, tenantId, category: "ORDER", kind: "ORDER_IMPORTED", title: "Import", body: "Rollback" });
    throw new Error("notification rollback");
  }), /notification rollback/);
  await t.test("outbox creation rolls back with the business transaction", async () => {
    assert.equal(await db.notificationEvent.count({ where: { eventKey: rollbackKey } }), 0);
  });
});
