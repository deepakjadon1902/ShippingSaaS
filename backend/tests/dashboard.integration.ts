import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { test } from "node:test";
import pino from "pino";
import { createApp } from "../src/app.js";
import { parseEnv } from "../src/config/env.js";
import { parseAuthEnv } from "../src/config/auth-env.js";
import { checkSchemaBaseline, createDatabase } from "../src/database/client.js";
import { Prisma } from "../src/generated/prisma/client.js";
import type { TenantRole, TenantStatus } from "../src/generated/prisma/enums.js";
import { sessionCookieSettings } from "../src/middleware/auth-boundary.js";
import { resolveSession } from "../src/modules/auth/session-middleware.js";
import { Sessions } from "../src/modules/auth/sessions.js";
import { dashboardAnalytics, deliveryAnalyticsQuery, orderAnalyticsQuery, shipmentAnalyticsQuery, tatAnalyticsQuery, trackingAnalyticsQuery } from "../src/modules/dashboard/analytics.js";
import { calendarDay, dashboardPeriod } from "../src/modules/dashboard/period.js";
import { activityQuery, attentionQuery } from "../src/modules/dashboard/workspace.js";
import { createPlatformRouter } from "../src/modules/tenancy/platform.js";
import { createTenantRouter } from "../src/modules/tenancy/router.js";
import { TenantScope } from "../src/modules/tenancy/scope.js";
import { cleanupDashboard, fixtureStates, seedDashboard, seedDashboardVolume } from "./dashboard-fixture.js";
import { billingTestDatabase } from "./cashfree-fixture.js";

const origin = "http://127.0.0.1:5173";
type Analytics = Awaited<ReturnType<typeof dashboardAnalytics>>;

test("Phase 13 dashboard through Express and MariaDB", async (t) => {
  const db = createDatabase(billingTestDatabase(process.env.TEST_DATABASE_URL));
  const config = parseEnv({ APP_ENV: "test", ALLOWED_ORIGINS: origin });
  const scope = new TenantScope(db, new Sessions(db, parseAuthEnv({ AUTH_SECRET: randomBytes(32).toString("hex") }, config)));
  const session = resolveSession(scope.sessions, false);
  const server = createApp(config, { logger: pino({ level: "silent" }), checkReadiness: checkSchemaBaseline(db), tenants: createTenantRouter(scope, session),
    platform: createPlatformRouter(scope, session) }).listen(0, "127.0.0.1");
  const tenants: string[] = [];
  const users: string[] = [];
  const tags: string[] = [];
  t.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    try {
      await cleanupDashboard(db, tenants, tags);
      await db.user.deleteMany({ where: { id: { in: users } } });
    } finally { await db.$disconnect(); }
  });
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}/api/v1`;
  function call(path: string, cookie?: string, headers?: HeadersInit) {
    return fetch(base + path, { headers: { ...(cookie && { Cookie: cookie }), ...headers } });
  }
  async function result<T>(response: Response, expected = 200) {
    const body = await response.json();
    assert.equal(response.status, expected, JSON.stringify(body));
    return (body.data ?? body.error) as T;
  }
  async function tenant(status: TenantStatus = "ACTIVE") {
    const { id } = await db.tenant.create({ data: { status, name: "Dashboard test business" } });
    tenants.push(id);
    return id;
  }
  async function account(tenantId?: string, role: TenantRole = "OWNER", platform = false) {
    const user = await db.user.create({ data: { name: "Dashboard test user", email: `${randomUUID()}@example.test`, emailVerifiedAt: new Date(),
      ...(platform && { platformRole: { create: { role: "SUPER_ADMIN" } } }) } });
    users.push(user.id);
    if (tenantId) await db.tenantMembership.create({ data: { tenantId, userId: user.id, role } });
    const { token } = await db.$transaction((tx) => scope.sessions.issue(tx, user.id));
    const identity = await scope.sessions.resolve(token, false);
    assert.ok(identity);
    if (tenantId) await scope.link(identity, tenantId);
    const cookie = `${sessionCookieSettings(false).name}=${token}`;
    return { cookie, identity, userId: user.id };
  }
  const tag = () => { const id = randomUUID().slice(0, 8); tags.push(id); return id; };
  const alpha = await tenant();
  const beta = await tenant();
  const empty = await tenant();
  const pending = await tenant("PENDING");
  const owner = await account(alpha);
  const other = await account(beta);
  const seeded = await seedDashboard(db, alpha, owner.userId, tag());
  const foreign = await seedDashboard(db, beta, other.userId, tag());
  const path = (id: string, endpoint = "analytics") => `/tenants/${id}/dashboard/${endpoint}`;
  const params = `period=custom&from=${seeded.range.from}&to=${seeded.range.to}`;
  const alphaPath = (endpoint = "analytics") => `${path(alpha, endpoint)}?${params}`;

  await t.test("server-selected tenant, membership and role gates block overrides and platform access", async () => {
    const admin = await account(undefined, "OWNER", true);
    const pendingOwner = await account(pending);
    for (const endpoint of ["analytics", "attention", "activity"]) {
      await result(await call(alphaPath(endpoint)), 401);
      await result(await call(alphaPath(endpoint), other.cookie), 404);
      await result(await call(alphaPath(endpoint), admin.cookie), 404);
      await result(await call(path(pending, endpoint), pendingOwner.cookie), 403);
    }
    await result(await call(alphaPath(), owner.cookie, { "X-Tenant-ID": beta }), 422);
    await result(await call(`${alphaPath()}&tenantId=${beta}`, owner.cookie), 422);
    for (const role of ["OWNER", "MANAGER", "OPERATOR", "VIEWER"] as const) {
      const user = role === "OWNER" ? owner : await account(alpha, role);
      const response = await call(alphaPath(), user.cookie);
      assert.equal(response.headers.get("cache-control"), "no-store");
      const body = await result<Analytics>(response);
      assert.equal(body.shipments.total, 13);
    }
    await db.tenantMembership.create({ data: { tenantId: empty, userId: owner.userId, role: "VIEWER" } });
    await scope.link(owner.identity, empty);
    await result(await call(alphaPath(), owner.cookie), 404);
    const data = await result<Analytics>(await call(`${path(empty)}?${params}`, owner.cookie));
    assert.equal(data.shipments.total, 0);
    assert.equal(data.orders.today, null);
    assert.deepEqual(data.couriers, []);
    assert.deepEqual(data.trends.map((row) => [row.orders, row.bookings, row.delivered]), [[0, 0, 0]]);
    assert.deepEqual(await result(await call(path(empty, "attention"), owner.cookie)), []);
    assert.deepEqual(await result(await call(path(empty, "activity"), owner.cookie)), { items: [], nextCursor: null });
    await scope.link(owner.identity, alpha);
  });

  await t.test("booked cohorts use exactly one current state, timed trends and authoritative delivery outcomes", async () => {
    const body = await result<Analytics>(await call(alphaPath(), owner.cookie));
    assert.deepEqual(body.orders, { total: 16, awaiting: 2, cancelled: 1, confirmed: 2, today: null, importRows: 3 });
    assert.equal(body.shipments.total, 13);
    assert.deepEqual(body.shipments.byStatus, Object.fromEntries(fixtureStates.map((status) => [status, 1])));
    assert.deepEqual(body.operations, { reconciliation: 1, pendingJobs: 2 });
    assert.equal(body.shipments.stale, 10);
    assert.equal(body.shipments.failedTracking, 1);
    assert.equal(body.shipments.failedLabels, 1);
    assert.equal(body.shipments.attention, 10);
    assert.ok(body.averageTatHours !== null && body.averageTatHours > 0);
    assert.deepEqual(body.trends, [{ day: seeded.range.from, orders: 16, bookings: 13, delivered: 2, attempts: 1, exceptions: 1, rto: 1 }]);
    assert.deepEqual(body.couriers.map(({ id, delivered, exceptions, volume, resolved }) => [id === seeded.provider, volume, delivered, exceptions, resolved]),
      [[true, 13, 1, 2, 2], [false, 0, 0, 0, 0]]);
    const current = await result<Analytics>(await call(`${path(alpha)}?period=today`, owner.cookie));
    assert.equal(current.orders.today, 1);
    assert.equal(current.shipments.total, 0);
  });

  await t.test("attention links, activity deduplication and keyset pages remain scoped and omit personal data", async () => {
    const attentionText = await (await call(alphaPath("attention"), owner.cookie)).text();
    const { data: items } = JSON.parse(attentionText) as { data: { id: string; kind: string; stale: boolean; failed: boolean; failedLabels: number }[] };
    assert.equal(items.filter((row) => row.id === seeded.byStatus.EXCEPTION.id).length, 1);
    assert.equal(items.find((row) => row.id === seeded.byStatus.EXCEPTION.id)?.failed, true);
    assert.equal(items.find((row) => row.id === seeded.byStatus.EXCEPTION.id)?.failedLabels, 0);
    assert.ok(items.some((row) => row.kind === "booking"));
    assert.ok(items.some((row) => row.id === seeded.order));
    assert.ok(!attentionText.includes(foreign.byStatus.EXCEPTION.id));
    const entries: { key: string; kind: string; id: string; event: string; at: string }[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 6; page++) {
      const response = await call(`${alphaPath("activity")}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`, owner.cookie);
      assert.equal(response.status, 200);
      const text = await response.text();
      assert.doesNotMatch(text + attentionText, /Private Recipient|private-recipient|Private Street|9001234567|provider reference fixture/);
      const body = JSON.parse(text).data as { items: typeof entries; nextCursor: string | null };
      assert.ok(body.items.length <= 12);
      entries.push(...body.items);
      cursor = body.nextCursor;
      if (!cursor) break;
    }
    assert.equal(cursor, null);
    assert.ok(entries.length > 24);
    assert.equal(new Set(entries.map((entry) => entry.key)).size, entries.length);
    assert.equal(entries.filter((entry) => entry.id === seeded.byStatus.EXCEPTION.id && entry.event === "EXCEPTION").length, 1);
    for (const event of ["ORDER_CREATED", "ORDER_CANCELLED", "SHIPMENT_BOOKED", "PICKED_UP", "DELIVERED", "RTO_INITIATED", "LABEL_GENERATED"]) {
      assert.ok(entries.some((entry) => entry.event === event), event);
    }
  });

  await t.test("validated filter limits and drill-down dates match the dashboard", async () => {
    for (const query of ["period=custom&from=2022-01-01&to=2024-01-01", "period=custom&from=2024-02-30&to=2024-03-03",
      "period=custom&from=2024-01-02&to=2024-01-01", "period=today&from=2024-01-01", "period=%27%20OR%20%271%27%3D%271", "period=last7&limit=999999"]) {
      await result(await call(`${path(alpha)}?${query}`, owner.cookie), 422);
    }
    await result(await call(`${alphaPath("activity")}&cursor=invalid`, owner.cookie), 422);
    const query = new URLSearchParams({ ...seeded.range, zone: "Asia/Kolkata", awaitingShipment: "true" });
    const order = await result<{ items: object[] }>(await call(`/tenants/${alpha}/orders?${query}`, owner.cookie));
    assert.equal(order.items.length, 2);
    const shipments = await result<{ items: object[] }>(await call(`/tenants/${alpha}/shipments?${new URLSearchParams({ ...seeded.range, state: "CANCELLED" })}`, owner.cookie));
    assert.equal(shipments.items.length, 1);
  });

  await t.test("repeatable reads remain consistent when tracking updates commit during a dashboard snapshot", async () => {
    const range = dashboardPeriod({ period: "custom", ...seeded.range });
    await scope.read(owner.identity, alpha, "reports.read", async (tx) => {
      const before = await dashboardAnalytics(tx, alpha, range);
      await db.trackingSync.update({ where: { shipmentId: seeded.byStatus.IN_TRANSIT.id },
        data: { status: "DELIVERED", statusAt: seeded.dayStart } });
      assert.equal((await dashboardAnalytics(tx, alpha, range)).shipments.byStatus.DELIVERED, before.shipments.byStatus.DELIVERED);
    });
    const after = await result<Analytics>(await call(alphaPath(), owner.cookie));
    assert.equal(after.shipments.byStatus.IN_TRANSIT, 0);
    assert.equal(after.shipments.byStatus.DELIVERED, 2);
  });

  await t.test("large tenant fixture remains bounded and reports actual query plans", async (stage) => {
    const business = await tenant();
    const user = await account(business, "VIEWER");
    const range = await seedDashboardVolume(db, business, tag(), new Date());
    const from = calendarDay(new Date(range.start.valueOf() - 4 * 86_400_000));
    const start = performance.now();
    const values = await result<Analytics>(await call(`${path(business)}?period=custom&from=${from}&to=${range.to}`, user.cookie));
    stage.diagnostic(`2,000 orders, 800 shipments and 2,400 tracking events. HTTP aggregation ${Math.round(performance.now() - start)} ms.`);
    assert.equal(values.orders.total, 1000);
    assert.equal(values.orders.awaiting, 600);
    assert.equal(values.shipments.total, 400);
    assert.equal(values.shipments.byStatus.DELIVERED, 400);
    assert.deepEqual(values.trends.map(({ orders, bookings, delivered, attempts, exceptions, rto }) => [orders, bookings, delivered, attempts, exceptions, rto]),
      Array.from({ length: 5 }, () => [200, 80, 80, 80, 80, 80]));
    assert.ok(performance.now() - start < 5000);
    for (const query of [orderAnalyticsQuery, shipmentAnalyticsQuery, trackingAnalyticsQuery, deliveryAnalyticsQuery, tatAnalyticsQuery, attentionQuery, activityQuery]) {
      const plan = await db.$queryRaw<{ table: string; key: string | null; type: string; rows: bigint | number | null }[]>(Prisma.sql`EXPLAIN ${query(business, range)}`);
      stage.diagnostic(`${query.name} ${JSON.stringify(plan.map(({ table, key, type, rows }) => ({ table, key, type, rows: Number(rows) })))}`);
      assert.ok(plan.some((entry) => entry.key), query.name);
    }
  });
});
