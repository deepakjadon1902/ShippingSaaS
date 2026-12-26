import type { Prisma } from "../../generated/prisma/client.js";
import { ApiError } from "../../middleware/errors.js";
import { lockUser } from "../auth/persistence.js";
import { recordOnboarding } from "../onboarding/history.js";
import { verificationStatus } from "../onboarding/verification.js";
import { updateBusinessProfile } from "../settings/service.js";
import type { BusinessProfileInput } from "../settings/validation.js";
import { changeStatus } from "./lifecycle.js";
import { auditTenant, pageOf, profileSelect, summarySelect, type PageQuery, type TenantActor, type TenantScope } from "./scope.js";

export type BusinessInput = Pick<Prisma.TenantCreateInput, "name" | "contactEmail" | "contactPhone">;

export class Businesses {
  constructor(private readonly scope: TenantScope) {}

  async create(actor: TenantActor, input: BusinessInput) {
    return this.scope.db.$transaction(async (db) => {
      const owner = await lockUser(db, actor.userId);
      await this.scope.sessions.requireActive(db, actor);
      if (!owner?.emailVerifiedAt) {
        throw new ApiError(403, "EMAIL_VERIFICATION_REQUIRED", "Verify your email before creating a business.");
      }
      const tenant = await db.tenant.create({
        data: { ...input, memberships: { create: { userId: actor.userId, role: "OWNER", status: "ACTIVE" } },
          application: { create: { ownerId: actor.userId } } },
        select: profileSelect,
      });
      await auditTenant(db, actor, tenant.id, "TENANT_CREATED");
      await recordOnboarding(db, actor, tenant.id, "ONBOARDING_REGISTERED", null, "REGISTERED");
      return tenant;
    });
  }

  async list(actor: TenantActor, { cursor, limit }: PageQuery) {
    const memberships = await this.scope.db.tenantMembership.findMany({
      where: { userId: actor.userId, status: "ACTIVE", tenant: { status: { not: "ARCHIVED" } },
        ...(cursor ? { tenantId: { gt: cursor } } : {}) },
      select: { tenant: { select: { ...summarySelect, application: { select: { state: true } } } }, role: true },
      orderBy: { tenantId: "asc" }, take: limit + 1,
    });
    return pageOf(memberships.map((row) => ({ ...row, tenant: {
      id: row.tenant.id, name: row.tenant.name, status: row.tenant.status,
      verificationStatus: verificationStatus(row.tenant.application?.state, row.tenant.status),
    } })), limit, (row) => row.tenant.id);
  }

  update(actor: TenantActor, id: string, input: BusinessProfileInput) {
    return this.scope.write(actor, id, "tenant.update", async (db) => {
      return updateBusinessProfile(db, actor, id, await this.scopeRole(db, actor, id), input);
    });
  }

  private async scopeRole(db: Prisma.TransactionClient, actor: TenantActor, tenantId: string) {
    const membership = await db.tenantMembership.findUnique({ where: { tenantId_userId: { tenantId, userId: actor.userId } }, select: { role: true } });
    if (!membership) throw new ApiError(404, "TENANT_RESOURCE_NOT_FOUND", "This business resource was not found.");
    return membership.role;
  }

  archive(actor: TenantActor, id: string) {
    return this.scope.write(actor, id, "tenant.delete", async (db) => {
      await changeStatus(db, actor, id, "ARCHIVED");
    });
  }
}
