import type { Prisma } from "../../generated/prisma/client.js";
import { ApiError } from "../../middleware/errors.js";
import { lockUser } from "../auth/persistence.js";
import { platformPermissions, type PlatformPermission } from "./permissions.js";
import type { TenantActor, TenantScope } from "./scope.js";

export async function requirePlatform(db: Prisma.TransactionClient, userId: string, permission: PlatformPermission) {
  const grant = await db.platformRoleGrant.findUnique({ where: { userId }, select: { role: true } });
  if (!grant || !platformPermissions[grant.role].includes(permission)) {
    throw new ApiError(403, "PLATFORM_PERMISSION_DENIED", "You do not have permission for this platform operation.");
  }
  return grant.role;
}

export async function authorizePlatformWrite(
  db: Prisma.TransactionClient, scope: TenantScope, actor: TenantActor, permission: PlatformPermission,
) {
  await lockUser(db, actor.userId);
  await scope.sessions.requireActive(db, actor);
  await db.$queryRaw`SELECT user_id FROM platform_role_grants WHERE user_id = ${actor.userId} FOR UPDATE`;
  return { ...actor, role: await requirePlatform(db, actor.userId, permission) };
}
