import type { Prisma, PrismaClient } from "../../generated/prisma/client.js";
import type { SessionIdentity, Sessions } from "../auth/sessions.js";
import { lockUser } from "../auth/persistence.js";
import { hasBillingAccess } from "../billing/state.js";
import { effectiveSubscription } from "../billing/state.js";
import { verificationStatus } from "../onboarding/verification.js";
import { ApiError } from "../../middleware/errors.js";
import { allowedMemberRoles, checkPermission, effectivePermissions, missing,
  selectableTenant, unavailable, type TenantPermission } from "./permissions.js";

export interface TenantActor extends SessionIdentity { requestId: string }

export const summarySelect = { id: true, name: true, status: true } satisfies Prisma.TenantSelect;
export const profileSelect = { ...summarySelect, legalName: true, contactEmail: true, contactPhone: true,
  addressLine1: true, addressLine2: true, city: true, region: true, postalCode: true, country: true,
  website: true, description: true, taxId: true,
  createdAt: true, updatedAt: true } satisfies Prisma.TenantSelect;

export function auditTenant(
  db: Prisma.TransactionClient, actor: TenantActor, tenantId: string, action: string, detail?: Prisma.InputJsonObject,
) {
  return db.tenantAuditEvent.create({
    data: { tenantId, actorId: actor.userId, requestId: actor.requestId, action, detail },
  });
}

export async function lockTenant(db: Prisma.TransactionClient, tenantId: string) {
  const rows = await db.$queryRaw<{ id: string }[]>`SELECT id FROM tenants WHERE id = ${tenantId} FOR UPDATE`;
  if (!rows.length) throw missing();
}

export interface PageQuery { cursor?: string; limit: number }

export function pageOf<T>(rows: T[], limit: number, identifier: (row: T) => string) {
  const items = rows.slice(0, limit);
  const last = items.at(-1);
  return { items, nextCursor: rows.length > limit && last ? identifier(last) : null };
}

export class TenantScope {
  constructor(readonly db: PrismaClient, readonly sessions: Sessions) {}

  selected(session: SessionIdentity) {
    return this.db.$transaction(async (db) => {
      const current = await this.current(db, session);
      if (!current.activeTenantId) return null;
      try {
        const selected = await tenantMembership(db, session.userId, current.activeTenantId);
        return { ...selected, userId: session.userId };
      } catch (error) {
        if (error instanceof ApiError && ["TENANT_UNAVAILABLE", "TENANT_RESOURCE_NOT_FOUND"].includes(error.code)) return null;
        throw error;
      }
    }, { isolationLevel: "RepeatableRead" });
  }

  async context(db: Prisma.TransactionClient, session: SessionIdentity, tenantId: string, permission: TenantPermission) {
    const current = await this.current(db, session);
    if (current.activeTenantId !== tenantId) throw missing();
    const scope = await tenantMembership(db, session.userId, tenantId);
    checkPermission(scope.permissions, permission);
    return { ...scope, userId: session.userId };
  }

  read<T>(session: SessionIdentity, tenantId: string, permission: TenantPermission,
    work: (db: Prisma.TransactionClient, scope: VerifiedTenant) => Promise<T>) {
    return this.db.$transaction(async (db) => work(db, await this.context(db, session, tenantId, permission)),
      { isolationLevel: "RepeatableRead" });
  }

  write<T>(session: SessionIdentity, tenantId: string, permission: TenantPermission,
    work: (db: Prisma.TransactionClient, scope: VerifiedTenant) => Promise<T>) {
    return this.db.$transaction(async (db) => {
      await lockTenant(db, tenantId);
      await lockUser(db, session.userId);
      await this.sessions.requireActive(db, session);
      return work(db, await this.context(db, session, tenantId, permission));
    }, { isolationLevel: "ReadCommitted" });
  }

  async link(session: SessionIdentity, tenantId: string) {
    const entitled = await this.db.tenantMembership.findUnique({
      where: { tenantId_userId: { tenantId, userId: session.userId } }, select: { status: true },
    });
    if (entitled?.status !== "ACTIVE") throw missing();
    return this.db.$transaction(async (db) => {
      await lockTenant(db, tenantId);
      await this.sessions.requireActive(db, session);
      const selected = await tenantMembership(db, session.userId, tenantId);
      await db.userSession.update({ where: { id: session.id }, data: { activeTenantId: tenantId } });
      return { ...selected, userId: session.userId };
    });
  }

  private async current(db: Prisma.TransactionClient, session: SessionIdentity) {
    const now = new Date();
    const current = await db.userSession.findFirst({
      where: { id: session.id, userId: session.userId, revokedAt: null, expiresAt: { gt: now }, idleExpiresAt: { gt: now } },
      select: { activeTenantId: true },
    });
    if (!current) throw new ApiError(401, "AUTH_REQUIRED", "Sign in to access this resource.");
    return current;
  }

}

export async function tenantMembership(db: Prisma.TransactionClient, userId: string, tenantId: string) {
  const member = await db.tenantMembership.findUnique({ where: { tenantId_userId: { tenantId, userId } },
    select: { role: true, status: true, tenant: { select: profileSelect } } });
  if (member?.status !== "ACTIVE") throw missing();
  if (!selectableTenant(member.tenant.status)) throw unavailable();
  const paidAccess = await tenantPaidAccess(db, tenantId);
  const [application, subscription] = await Promise.all([
    db.businessApplication.findUnique({ where: { tenantId }, select: { state: true } }),
    db.businessSubscription.findUnique({ where: { tenantId }, select: { state: true, periodEnd: true, graceUntil: true, hold: true, currentCheckoutId: true, renewalFailedAt: true, cancelAtEnd: true, cancelledAt: true } }),
  ]);
  return { tenant: { ...member.tenant, verificationStatus: verificationStatus(application?.state, member.tenant.status) }, role: member.role,
    permissions: effectivePermissions(member.role, member.tenant.status, paidAccess), assignableRoles: allowedMemberRoles(member.role),
    subscriptionState: subscription ? effectiveSubscription(subscription, new Date()) : null, paidAccess };
}

export async function tenantPaidAccess(db: Prisma.TransactionClient, tenantId: string) {
  const [subscription, application] = await Promise.all([
    db.businessSubscription.findUnique({ where: { tenantId }, select: {
    hold: true, periodEnd: true, graceUntil: true, renewalFailedAt: true, cancelAtEnd: true, cancelledAt: true, currentCheckoutId: true,
    } }),
    db.businessApplication.findUnique({ where: { tenantId }, select: { tenantId: true } }),
  ]);
  // Preserve operational access for pre-onboarding tenants created before the
  // billing workflow existed. Every new tenant is created with an application,
  // so new tenants require a verified, paid subscription.
  if (!subscription && !application) return true;
  return Boolean(subscription && (!subscription.currentCheckoutId && !subscription.hold || hasBillingAccess(subscription)));
}

export type VerifiedTenant = Awaited<ReturnType<TenantScope["context"]>>;
