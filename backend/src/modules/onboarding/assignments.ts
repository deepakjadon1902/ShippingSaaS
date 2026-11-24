import type { Prisma } from "../../generated/prisma/client.js";
import { ApiError } from "../../middleware/errors.js";
import { applicationRecord, applicationStatesForAssignment, lifecycleConflict,
  requireIndependentAdmin, transition, validPendingTenant } from "./applications.js";
import type { AdminActor } from "./history.js";

const unavailablePlan = () => new ApiError(422, "PLAN_UNAVAILABLE", "Select an enabled plan.");
const unavailableProvider = () => new ApiError(422, "PROVIDER_UNAVAILABLE", "Select an enabled provider.");
const overLimit = () => new ApiError(409, "SERVICE_LIMIT_REACHED", "This assignment would exceed the plan’s courier limit.");

export async function assignPlan(db: Prisma.TransactionClient, actor: AdminActor, tenantId: string, planId: string) {
  await validPendingTenant(db, tenantId);
  const application = await applicationRecord(db, tenantId);
  if (application.state !== "ADMIN_APPROVED" && !applicationStatesForAssignment.includes(application.state)) {
    throw lifecycleConflict();
  }
  await requireIndependentAdmin(db, actor, application);
  await db.$queryRaw`SELECT id FROM onboarding_plans WHERE id = ${planId} FOR UPDATE`;
  const plan = await db.onboardingPlan.findUnique({ where: { id: planId } });
  if (!plan?.enabled) throw unavailablePlan();
  const count = await db.tenantCourierAssignment.count({ where: { tenantId, active: true } });
  if (count > plan.serviceLimit) throw overLimit();
  if (application.assignedPlanId === planId && application.planName === plan.name && application.serviceLimit === plan.serviceLimit) return;
  await transition(db, actor, application, count ? "SERVICES_ASSIGNED" : "PLAN_ASSIGNED", "ONBOARDING_PLAN_ASSIGNED",
    { previousPlanId: application.assignedPlanId, planId, planName: plan.name, serviceLimit: plan.serviceLimit },
    { assignedPlanId: planId, planName: plan.name, serviceLimit: plan.serviceLimit });
}

export async function changeAssignment(
  db: Prisma.TransactionClient, actor: AdminActor, tenantId: string, providerId: string, operation: "CREATE" | "ACTIVATE" | "DEACTIVATE",
) {
  await validPendingTenant(db, tenantId);
  const app = await applicationRecord(db, tenantId);
  if (!applicationStatesForAssignment.includes(app.state) || !app.assignedPlanId || !app.serviceLimit) throw lifecycleConflict();
  await requireIndependentAdmin(db, actor, app);
  const key = { tenantId_providerId: { tenantId, providerId } };
  const existing = await db.tenantCourierAssignment.findUnique({ where: key });
  if (existing && operation === "CREATE") {
    throw new ApiError(409, "ASSIGNMENT_EXISTS", "This provider already has an assignment for the business.");
  }
  if (!existing && operation !== "CREATE") {
    throw new ApiError(404, "ASSIGNMENT_NOT_FOUND", "This provider assignment was not found.");
  }
  const active = operation !== "DEACTIVATE";
  if (existing?.active === active) return;
  let count = await db.tenantCourierAssignment.count({ where: { tenantId, active: true } });
  if (active) {
    await db.$queryRaw`SELECT id FROM courier_providers WHERE id = ${providerId} FOR UPDATE`;
    const provider = await db.courierProvider.findUnique({ where: { id: providerId }, select: { enabled: true } });
    if (!provider?.enabled) throw unavailableProvider();
    if (count >= app.serviceLimit) throw overLimit();
    count++;
  } else count--;
  if (existing) await db.tenantCourierAssignment.update({ where: key, data: { active } });
  else await db.tenantCourierAssignment.create({ data: { tenantId, providerId, active } });
  await transition(db, actor, app, count ? "SERVICES_ASSIGNED" : "PLAN_ASSIGNED", "ONBOARDING_COURIER_ASSIGNED",
    { providerId, previousActive: existing?.active ?? null, active, operation });
}

export async function beginPaymentHandoff(db: Prisma.TransactionClient, actor: AdminActor, tenantId: string) {
  await validPendingTenant(db, tenantId);
  const app = await applicationRecord(db, tenantId);
  if (app.state === "PAYMENT_PENDING") return;
  if (app.state !== "SERVICES_ASSIGNED" || !app.assignedPlanId || !app.serviceLimit) throw lifecycleConflict();
  await requireIndependentAdmin(db, actor, app);
  const assignments = await db.tenantCourierAssignment.findMany({
    where: { tenantId, active: true }, select: { providerId: true }, orderBy: { providerId: "asc" }, take: app.serviceLimit + 1,
  });
  if (assignments.length > app.serviceLimit) throw overLimit();
  if (!assignments.length) throw lifecycleConflict();
  await db.$queryRaw`SELECT id FROM onboarding_plans WHERE id = ${app.assignedPlanId} FOR UPDATE`;
  if (!(await db.onboardingPlan.findUnique({ where: { id: app.assignedPlanId } }))?.enabled) throw unavailablePlan();
  for (const { providerId } of assignments) {
    await db.$queryRaw`SELECT id FROM courier_providers WHERE id = ${providerId} FOR UPDATE`;
    if (!(await db.courierProvider.findUnique({ where: { id: providerId }, select: { enabled: true } }))?.enabled) {
      throw unavailableProvider();
    }
  }
  await transition(db, actor, app, "PAYMENT_PENDING", "ONBOARDING_PAYMENT_PENDING", { activeServices: assignments.length });
}
