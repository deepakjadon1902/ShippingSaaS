import type { Request, Router } from "express";
import { z } from "zod";
import { validate } from "../auth/validation.js";
import { actor, id } from "../tenancy/http.js";
import type { TenantScope } from "../tenancy/scope.js";
import { dashboardAnalytics } from "./analytics.js";
import { dashboardPeriod, dashboardPeriodQuery } from "./period.js";
import { dashboardActivity, dashboardAttention } from "./workspace.js";

const activity = dashboardPeriodQuery.extend({ cursor: z.string().max(90).transform((value, ctx) => {
  const [at, key, ...rest] = value.split("|");
  const timestamp = z.iso.datetime({ precision: 3 }).safeParse(at);
  if (!timestamp.success || !key || rest.length ||
    !/^(?:order|shipment|tracking|label):[0-9a-f-]{36}(?::\d{1,10})?$/.test(key)) {
    ctx.addIssue({ code: "custom", message: "Use a valid activity cursor." });
    return z.NEVER;
  }
  return { at: new Date(timestamp.data), key };
}).optional() });
const tenantId = (req: Request) => validate(id, req.params.tenantId);

export function mountDashboard(router: Router, scope: TenantScope) {
  router.get("/dashboard/analytics", async (req, res) => {
    const range = dashboardPeriod(validate(dashboardPeriodQuery, req.query));
    const data = await scope.read(actor(res), tenantId(req), "reports.read",
      (db, verified) => dashboardAnalytics(db, verified.tenant.id, range));
    res.json({ data });
  });
  router.get("/dashboard/attention", async (req, res) => {
    const range = dashboardPeriod(validate(dashboardPeriodQuery, req.query));
    const data = await scope.read(actor(res), tenantId(req), "reports.read",
      (db, verified) => dashboardAttention(db, verified.tenant.id, range));
    res.json({ data });
  });
  router.get("/dashboard/activity", async (req, res) => {
    const { cursor, ...query } = validate(activity, req.query);
    const range = dashboardPeriod(query);
    const data = await scope.read(actor(res), tenantId(req), "reports.read",
      (db, verified) => dashboardActivity(db, verified.tenant.id, range, cursor));
    res.json({ data });
  });
}
