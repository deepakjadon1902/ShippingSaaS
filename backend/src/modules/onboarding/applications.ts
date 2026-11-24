import type { Prisma } from "../../generated/prisma/client.js";
import type { BusinessApplication, OnboardingState } from "../../generated/prisma/client.js";
import type { z } from "zod";
import { ApiError } from "../../middleware/errors.js";
import { missing } from "../tenancy/permissions.js";
import { pageOf, type TenantActor } from "../tenancy/scope.js";
import { recordOnboarding, type AdminActor } from "./history.js";
import type { applicationInput, applicationQuery, reviewInput } from "./validation.js";

const planChoices = { id: true, name: true, description: true, serviceLimit: true } satisfies Prisma.OnboardingPlanSelect;
export const applicationStatesForAssignment: OnboardingState[] = ["PLAN_ASSIGNED", "SERVICES_ASSIGNED"];
const resubmittable: OnboardingState[] = ["REGISTERED", "EMAIL_VERIFICATION", "INFORMATION_REQUESTED", "REJECTED"];
export const lifecycleConflict = () => new ApiError(409, "APPLICATION_STATE_CONFLICT", "This action is unavailable at the current application stage.");
export const validPendingTenant = async (db: Prisma.TransactionClient, tenantId: string) => {
  if ((await db.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { status: true } })).status !== "PENDING") {
    throw lifecycleConflict();
  }
};

export async function applicationRecord(db: Prisma.TransactionClient, tenantId: string) {
  const row = await db.businessApplication.findUnique({ where: { tenantId } });
  if (!row) throw missing();
  return row;
}

export async function transition(
  db: Prisma.TransactionClient, actor: TenantActor, app: BusinessApplication, state: OnboardingState,
  action: string, metadata: Prisma.InputJsonObject = {}, changes: Prisma.BusinessApplicationUncheckedUpdateInput = {},
) {
  await db.businessApplication.update({ where: { tenantId: app.tenantId }, data: { ...changes, state } });
  await recordOnboarding(db, actor, app.tenantId, action, app.state, state, metadata);
}

export async function submitApplication(
  db: Prisma.TransactionClient, actor: TenantActor, tenantId: string, input: z.infer<typeof applicationInput>,
) {
  await validPendingTenant(db, tenantId);
  const user = await db.user.findUniqueOrThrow({ where: { id: actor.userId }, select: { email: true, emailVerifiedAt: true } });
  if (!user.emailVerifiedAt) throw new ApiError(403, "EMAIL_VERIFICATION_REQUIRED", "Verify your email to submit the application.");
  let app = await db.businessApplication.findUnique({ where: { tenantId } });
  if (!app) {
    app = await db.businessApplication.create({ data: { tenantId, ownerId: actor.userId } });
    await recordOnboarding(db, actor, tenantId, "ONBOARDING_REGISTERED", null, "REGISTERED");
  }
  if (!resubmittable.includes(app.state)) throw lifecycleConflict();
  if (app.state === "INFORMATION_REQUESTED" && !input.response) {
    throw new ApiError(422, "APPLICATION_RESPONSE_REQUIRED", "Respond to the request before resubmitting.");
  }
  if (input.requestedPlanId) {
    const plan = await db.onboardingPlan.findFirst({ where: { id: input.requestedPlanId, enabled: true }, select: { id: true } });
    if (!plan) throw new ApiError(422, "PLAN_UNAVAILABLE", "Select an enabled plan.");
  }
  if (app.state === "REGISTERED") {
    await transition(db, actor, app, "EMAIL_VERIFICATION", "ONBOARDING_EMAIL_REVIEW", {
      emailVerifiedAt: user.emailVerifiedAt.toISOString(),
    });
    app = { ...app, state: "EMAIL_VERIFICATION" };
  }
  const revision = app.revision + 1;
  // Preserve the submitted contact and business fields alongside the requested plan ID.
  await db.businessApplicationSubmission.create({ data: {
    ...input, tenantId, revision, submittedBy: actor.userId, email: user.email, emailVerifiedAt: user.emailVerifiedAt,
  } });
  await transition(db, actor, app, "PENDING_APPROVAL", "ONBOARDING_SUBMITTED", { revision },
    { revision, submittedAt: new Date(), reviewNote: null });
}

export async function review(
  db: Prisma.TransactionClient, actor: AdminActor, tenantId: string, input: z.infer<typeof reviewInput>,
) {
  await validPendingTenant(db, tenantId);
  const app = await applicationRecord(db, tenantId);
  if (app.state !== "PENDING_APPROVAL" || app.revision !== input.revision) throw lifecycleConflict();
  await requireIndependentAdmin(db, actor, app);
  const state = { APPROVE: "ADMIN_APPROVED", REJECT: "REJECTED", REQUEST_INFORMATION: "INFORMATION_REQUESTED" } as const;
  const reason = "reason" in input ? input.reason : null;
  await transition(db, actor, app, state[input.decision], "ONBOARDING_REVIEWED",
    { decision: input.decision, revision: app.revision }, { reviewNote: reason });
  // Store the reviewer message with the private submission; keep audit logs limited to metadata.
  if (reason) {
    await db.businessApplicationSubmission.update({
      where: { tenantId_revision: { tenantId, revision: app.revision } }, data: { reviewNote: reason },
    });
  }
}

export async function requireIndependentAdmin(db: Prisma.TransactionClient, actor: AdminActor, app: BusinessApplication) {
  const tenantId = app.tenantId;
  const owner = await db.tenantMembership.findUnique({
    where: { tenantId_userId: { tenantId, userId: actor.userId } }, select: { role: true, status: true },
  });
  const submitter = await db.businessApplicationSubmission.findUniqueOrThrow({
    where: { tenantId_revision: { tenantId, revision: app.revision } }, select: { submittedBy: true },
  });
  if (actor.userId === app.ownerId || actor.userId === submitter.submittedBy || (owner?.role === "OWNER" && owner.status === "ACTIVE")) {
    throw new ApiError(403, "SELF_REVIEW_DENIED", "Another administrator must review this application.");
  }
}

export async function listApplications(db: Prisma.TransactionClient, { q, state, cursor, limit }: z.infer<typeof applicationQuery>) {
  const items = await db.businessApplication.findMany({
    where: {
      ...(cursor ? { tenantId: { gt: cursor } } : {}), state,
      ...(q ? { OR: [{ tenant: { name: { contains: q } } }, { submissions: { some: {
        OR: [{ legalName: { contains: q } }, { contactName: { contains: q } }, { email: { contains: q } }],
      } } }] } : {}),
    },
    select: { tenant: { select: { id: true, name: true, status: true } }, state: true, submittedAt: true, planName: true },
    orderBy: { tenantId: "asc" }, take: limit + 1,
  });
  return pageOf(items, limit, (row) => row.tenant.id);
}

export async function applicationDetail(db: Prisma.TransactionClient, tenantId: string, admin: boolean, userId: string) {
  const [tenant, app, assignments] = await Promise.all([
    db.tenant.findUnique({ where: { id: tenantId }, select: { id: true, name: true, status: true, createdAt: true } }),
    db.businessApplication.findUnique({
      where: { tenantId },
      select: { state: true, reviewNote: true, submittedAt: true, planName: true, serviceLimit: true, assignedPlanId: true,
        owner: { select: { name: true, email: true, phone: true, emailVerifiedAt: true } },
        submissions: { orderBy: { revision: "desc" }, take: 1, include: { requestedPlan: { select: { name: true } } } } },
    }),
    db.tenantCourierAssignment.findMany({
      where: { tenantId, ...(admin ? {} : { active: true }) },
      select: { active: true, provider: { select: { id: true, name: true, enabled: true } } },
      orderBy: [{ active: "desc" }, { providerId: "asc" }], take: 100,
    }),
  ]);
  if (!tenant) throw missing();
  const plans = admin ? [] : await db.onboardingPlan.findMany({
    where: { enabled: true }, select: planChoices, orderBy: { code: "asc" }, take: 100,
  });
  const viewer = admin ? null : await db.user.findUnique({ where: { id: userId }, select: { emailVerifiedAt: true } });
  return { tenant, application: app ? { ...app, latest: app.submissions[0] ?? null, submissions: undefined } : null,
    assignments, plans, emailVerified: Boolean(viewer?.emailVerifiedAt) };
}

export async function submissionHistory(db: Prisma.TransactionClient, tenantId: string, before: number | undefined, limit: number) {
  const rows = await db.businessApplicationSubmission.findMany({
    where: { tenantId, ...(before ? { revision: { lt: before } } : {}) },
    orderBy: { revision: "desc" }, take: limit + 1,
    include: { requestedPlan: { select: { name: true } } },
  });
  return pageOf(rows, limit, (row) => String(row.revision));
}
