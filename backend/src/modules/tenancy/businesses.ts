import type { Prisma } from "../../generated/prisma/client.js";
import { ApiError } from "../../middleware/errors.js";
import { lockUser } from "../auth/persistence.js";
import { recordOnboarding } from "../onboarding/history.js";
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
      select: { tenant: { select: summarySelect }, role: true },
      orderBy: { tenantId: "asc" }, take: limit + 1,
    });
    return pageOf(memberships, limit, (row) => row.tenant.id);
  }

  update(actor: TenantActor, id: string, input: Partial<BusinessInput>) {
    return this.scope.write(actor, id, "tenant.update", async (db) => {
      const result = await db.tenant.update({ where: { id }, data: input, select: profileSelect });
      await auditTenant(db, actor, id, "TENANT_UPDATED", { fields: Object.keys(input) });
      return result;
    });
  }

  archive(actor: TenantActor, id: string) {
    return this.scope.write(actor, id, "tenant.delete", async (db) => {
      await changeStatus(db, actor, id, "ARCHIVED");
    });
  }
}
