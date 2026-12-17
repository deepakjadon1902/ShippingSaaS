import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { ApiError } from "../../middleware/errors.js";
import type { TenantScope } from "../tenancy/scope.js";
import { actor, id, pagination } from "../tenancy/http.js";
import { validate } from "../auth/validation.js";
import { auditPlatform } from "../onboarding/history.js";
import { authorizePlatformWrite } from "../tenancy/platform-access.js";
import { schedule } from "../billing/subscriptions.js";
import { pageOf } from "../tenancy/scope.js";
import { listNotifications, markAllRead, markRead, preferences, setPreference, unreadCount } from "./service.js";
import { notificationCategories } from "./templates.js";

const preferenceInput = z.strictObject({ category: z.enum(notificationCategories), inAppEnabled: z.boolean(), emailEnabled: z.boolean() });

export function mountTenantNotifications(router: Router, scope: TenantScope) {
  router.get("/notifications", async (req, res) => {
    const tenantId = res.locals.verifiedTenant.tenant.id as string;
    const query = validate(pagination, req.query);
    res.json({ data: await scope.read(actor(res), tenantId, "notifications.read", (db) => listNotifications(db, actor(res).userId, tenantId, query.cursor)) });
  });
  router.get("/notifications/unread-count", async (_req, res) => {
    const tenantId = res.locals.verifiedTenant.tenant.id as string;
    res.json({ data: { count: await scope.read(actor(res), tenantId, "notifications.read", (db) => unreadCount(db, actor(res).userId, tenantId)) } });
  });
  router.post("/notifications/:notificationId/read", async (req, res) => {
    const tenantId = res.locals.verifiedTenant.tenant.id as string;
    const result = await scope.write(actor(res), tenantId, "notifications.read", (db) => markRead(db, actor(res).userId, tenantId, validate(id, req.params.notificationId)));
    res.json({ data: { updated: result.count } });
  });
  router.post("/notifications/read-all", async (_req, res) => {
    const tenantId = res.locals.verifiedTenant.tenant.id as string;
    const result = await scope.write(actor(res), tenantId, "notifications.read", (db) => markAllRead(db, actor(res).userId, tenantId));
    res.json({ data: { updated: result.count } });
  });
  router.get("/notification-preferences", async (_req, res) => {
    const tenantId = res.locals.verifiedTenant.tenant.id as string;
    res.json({ data: await scope.read(actor(res), tenantId, "notifications.read", (db) => preferences(db, actor(res).userId, tenantId)) });
  });
  router.patch("/notification-preferences", async (req, res) => {
    const tenantId = res.locals.verifiedTenant.tenant.id as string;
    const input = validate(preferenceInput, req.body);
    res.json({ data: await scope.write(actor(res), tenantId, "notifications.read", (db) => setPreference(db, actor(res).userId, tenantId, input.category, input.inAppEnabled, input.emailEnabled)) });
  });
}

export function mountPlatformNotifications(router: Router, scope: TenantScope, requirePermission: (permission: "platform.communications.read" | "platform.communications.manage") => RequestHandler) {
  router.get("/communications", requirePermission("platform.communications.read"), async (req, res) => {
    const { cursor, limit } = validate(pagination, req.query);
    const rows = await scope.db.notificationEmail.findMany({ where: cursor ? { id: { lt: cursor } } : undefined,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: limit + 1,
      select: { id: true, tenantId: true, recipient: true, templateKey: true, templateVersion: true, state: true, attempts: true, lastError: true,
        providerMessageId: true, createdAt: true, sentAt: true, deliveredAt: true, tenant: { select: { name: true } } } });
    res.json({ data: pageOf(rows, limit, (row) => row.id) });
  });
  router.get("/communications/summary", requirePermission("platform.communications.read"), async (_req, res) => {
    const grouped = await scope.db.notificationEmail.groupBy({ by: ["state"], _count: { _all: true } });
    const events = await scope.db.notificationEvent.count();
    res.json({ data: { events, deliveries: Object.fromEntries(grouped.map((row) => [row.state, row._count._all])) } });
  });
  router.post("/communications/:emailId/retry", requirePermission("platform.communications.manage"), async (req, res) => {
    const emailId = validate(id, req.params.emailId);
    const admin = actor(res);
    const result = await scope.db.$transaction(async (db) => {
      const authorized = await authorizePlatformWrite(db, scope, admin, "platform.communications.manage");
      const email = await db.notificationEmail.findUnique({ where: { id: emailId } });
      if (!email) throw new ApiError(404, "NOTIFICATION_EMAIL_NOT_FOUND", "The notification email could not be found.");
      if (!["FAILED", "UNKNOWN"].includes(email.state)) throw new ApiError(409, "NOTIFICATION_RETRY_UNAVAILABLE", "Only failed or unknown deliveries can be retried.");
      await db.notificationEmail.update({ where: { id: email.id }, data: { state: "QUEUED", nextAttemptAt: new Date(), lastError: null } });
      const job = await db.billingJob.findUnique({ where: { dedupeKey: `notification-email:${email.id}` }, select: { id: true } });
      if (job) await db.billingJob.update({ where: { id: job.id }, data: { state: "QUEUED", attempts: 0, lastError: null, runAt: new Date(), claimToken: null, leaseUntil: null } });
      else await schedule(db, "EMAIL_DELIVERY", email.id, `notification-email:${email.id}`);
      await auditPlatform(db, authorized, "NOTIFICATION_EMAIL_RETRY_QUEUED", { emailId }, email.tenantId ?? undefined);
      return { id: email.id, state: "QUEUED" as const };
    });
    res.json({ data: result });
  });
}
