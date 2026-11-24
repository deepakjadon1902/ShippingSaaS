import type { Prisma } from "../../generated/prisma/client.js";
import type { CourierCapabilityKind } from "../../generated/prisma/enums.js";
import type { z } from "zod";
import { ApiError } from "../../middleware/errors.js";
import { uniqueConflict } from "../auth/persistence.js";
import { missing } from "../tenancy/permissions.js";
import { pageOf, type PageQuery } from "../tenancy/scope.js";
import { auditPlatform, type AdminActor } from "./history.js";
import type { planInput, providerInput } from "./validation.js";

const planFields = { id: true, code: true, name: true, description: true, enabled: true, serviceLimit: true,
  proposedMonthlyPrice: true } satisfies Prisma.OnboardingPlanSelect;
const providerFields = { id: true, code: true, name: true, enabled: true,
  capabilities: { select: { kind: true, enabled: true, verifiedAt: true }, orderBy: { kind: "asc" } },
} satisfies Prisma.CourierProviderSelect;

export async function plans(db: Prisma.TransactionClient, { cursor, limit }: PageQuery) {
  const rows = await db.onboardingPlan.findMany({
    where: cursor ? { id: { gt: cursor } } : undefined,
    select: planFields, orderBy: { id: "asc" }, take: limit + 1,
  });
  return pageOf(rows, limit, (row) => row.id);
}

export async function providers(db: Prisma.TransactionClient, { cursor, limit }: PageQuery) {
  const rows = await db.courierProvider.findMany({
    where: cursor ? { id: { gt: cursor } } : undefined,
    select: providerFields, orderBy: { id: "asc" }, take: limit + 1,
  });
  return pageOf(rows, limit, (row) => row.id);
}

export async function savePlan(db: Prisma.TransactionClient, actor: AdminActor, data: z.infer<typeof planInput>,
  target: { id: string } | { code: string }) {
  if ("code" in target) {
    const current = await db.onboardingPlan.create({ data: { ...data, code: target.code }, select: planFields })
      .catch((error: unknown) => { if (uniqueConflict(error)) throw duplicate(); throw error; });
    await auditPlatform(db, actor, "ONBOARDING_PLAN_CREATED", { planId: current.id, serviceLimit: current.serviceLimit });
    return current;
  }
  const previous = await db.onboardingPlan.findUnique({ where: { id: target.id }, select: planFields });
  if (!previous) throw missing();
  if (previous.name === data.name && previous.description === data.description && previous.enabled === data.enabled &&
    previous.serviceLimit === data.serviceLimit && previous.proposedMonthlyPrice.equals(data.proposedMonthlyPrice)) return previous;
  const current = await db.onboardingPlan.update({ where: { id: target.id },
    data: { ...data, billingRevision: { increment: 1 } }, select: planFields });
  await auditPlatform(db, actor, "ONBOARDING_PLAN_UPDATED", { planId: current.id, from: planMetadata(previous), to: planMetadata(current) });
  return current;
}

function planMetadata(plan: Prisma.OnboardingPlanGetPayload<{ select: typeof planFields }>) {
  return { enabled: plan.enabled, name: plan.name, serviceLimit: plan.serviceLimit, proposedMonthlyPrice: plan.proposedMonthlyPrice.toFixed(2) };
}

export async function saveProvider(db: Prisma.TransactionClient, actor: AdminActor, data: z.infer<typeof providerInput>,
  target: { id: string } | { code: string }) {
  if ("code" in target) {
    const current = await db.courierProvider.create({ data: { ...data, code: target.code }, select: providerFields })
      .catch((error: unknown) => { if (uniqueConflict(error)) throw duplicate(); throw error; });
    await auditPlatform(db, actor, "COURIER_PROVIDER_CREATED", { providerId: current.id, enabled: current.enabled });
    return current;
  }
  const previous = await db.courierProvider.findUnique({ where: { id: target.id }, select: providerFields });
  if (!previous) throw missing();
  if (previous.name === data.name && previous.enabled === data.enabled) return previous;
  const current = await db.courierProvider.update({ where: { id: target.id }, data, select: providerFields });
  await auditPlatform(db, actor, "COURIER_PROVIDER_UPDATED", { providerId: current.id,
    from: { name: previous.name, enabled: previous.enabled }, to: { name: current.name, enabled: current.enabled } });
  return current;
}

const duplicate = () => new ApiError(409, "CATALOG_CODE_EXISTS", "A catalog entry with that code already exists.");

export async function setCapability(
  db: Prisma.TransactionClient, actor: AdminActor, providerId: string, kind: CourierCapabilityKind, enabled: boolean,
) {
  const provider = await db.courierProvider.findUnique({ where: { id: providerId }, select: { code: true, enabled: true } });
  if (!provider) throw missing();
  const key = { providerId_kind: { providerId, kind } };
  const capability = await db.courierCapability.findUnique({ where: key });
  if (enabled && (!provider.enabled || !capability?.reference.trim() || capability.verifiedAt > new Date() ||
    (provider.code === "trackcourier" && kind !== "TRACKING"))) {
    throw new ApiError(422, "CAPABILITY_UNVERIFIED", "Only verified capabilities of enabled providers may be enabled.");
  }
  if (!capability || capability.enabled === enabled) return;
  await db.courierCapability.update({ where: key, data: { enabled } });
  await auditPlatform(db, actor, "COURIER_CAPABILITY_UPDATED", { providerId, kind, from: capability.enabled, to: enabled });
}
