import type { Prisma } from "../../generated/prisma/client.js";
import type { OnboardingState, PlatformRole } from "../../generated/prisma/enums.js";
import type { TenantActor } from "../tenancy/scope.js";
import { auditTenant } from "../tenancy/scope.js";

export type AdminActor = TenantActor & { role: PlatformRole };

export function auditPlatform(
  db: Prisma.TransactionClient, actor: AdminActor, action: string, detail: Prisma.InputJsonObject, tenantId?: string,
) {
  return db.platformAuditEvent.create({ data: {
    tenantId, actorId: actor.userId, actorRole: actor.role, requestId: actor.requestId, action, detail,
  } });
}

export async function recordOnboarding(
  db: Prisma.TransactionClient, actor: TenantActor | AdminActor, tenantId: string, action: string,
  from: OnboardingState | null, to: OnboardingState, metadata: Prisma.InputJsonObject = {},
) {
  const detail = { from, to, ...metadata };
  await auditTenant(db, actor, tenantId, action, detail);
  if ("role" in actor) await auditPlatform(db, actor, action, detail, tenantId);
}
