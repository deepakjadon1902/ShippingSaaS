import type { Prisma } from "../../generated/prisma/client.js";
import type { MembershipStatus, TenantRole } from "../../generated/prisma/enums.js";
import { ApiError } from "../../middleware/errors.js";
import { lockUser } from "../auth/persistence.js";
import { newToken, tokenHash } from "../auth/security.js";
import { canManageRole, checkPermission, effectivePermissions, forbidden, missing, selectableTenant,
  type TenantPermission } from "./permissions.js";
import { auditTenant, lockTenant, pageOf, type PageQuery, type TenantActor, type TenantScope } from "./scope.js";
import { emitNotification } from "../notifications/service.js";

const invitationSelect = {
  id: true, email: true, role: true, status: true, expiresAt: true, updatedAt: true,
} satisfies Prisma.TenantInvitationSelect;

function invitationInfo(invitation: Prisma.TenantInvitationGetPayload<{ select: typeof invitationSelect }>) {
  return {
    ...invitation,
    status: invitation.status === "PENDING" && invitation.expiresAt <= new Date() ? "EXPIRED" as const : invitation.status,
  };
}

const memberSelect = {
  userId: true, role: true, status: true, createdAt: true,
  user: { select: { name: true, email: true } },
} satisfies Prisma.TenantMembershipSelect;

const invalidInvitation = () => new ApiError(400, "INVALID_INVITATION", "This invitation is invalid, expired or unavailable.");

export interface MemberChanges { role?: TenantRole; status?: Exclude<MembershipStatus, "REMOVED">; reason?: string }

export class Team {
  constructor(private readonly scope: TenantScope) {}

  list(actor: TenantActor, tenantId: string, { cursor, limit }: PageQuery) {
    return this.scope.read(actor, tenantId, "members.read", async (db) => pageOf(
      await db.tenantMembership.findMany({
        where: { tenantId, status: { not: "REMOVED" }, ...(cursor ? { userId: { gt: cursor } } : {}) },
        select: memberSelect, take: limit + 1, orderBy: { userId: "asc" },
      }),
      limit, (row) => row.userId,
    ));
  }

  change(actor: TenantActor, tenantId: string, target: string, input: MemberChanges) {
    return this.writeMember(actor, tenantId, target, "members.update", input);
  }

  remove(actor: TenantActor, tenantId: string, target: string, reason?: string) {
    return this.writeMember(actor, tenantId, target, "members.remove", { status: "REMOVED", reason });
  }

  private writeMember(actor: TenantActor, tenantId: string, target: string,
    permission: TenantPermission, input: { role?: TenantRole; status?: MembershipStatus; reason?: string }) {
    return this.scope.write(actor, tenantId, permission, async (db, scope) => {
      const key = { tenantId_userId: { tenantId, userId: target } };
      const member = await db.tenantMembership.findUnique({ where: key });
      if (!member || member.status === "REMOVED") throw missing();
      const role = input.role ?? member.role;
      const status = input.status ?? member.status;
      const reason = "reason" in input && typeof input.reason === "string" ? input.reason : undefined;
      if (target === actor.userId && member.role === "OWNER" && (role !== member.role || status !== member.status)) {
        throw new ApiError(409, "OWNER_SELF_CHANGE", "An owner must use an explicit ownership transfer before changing their own access.");
      }
      if (!canManageRole(scope.role, member.role) || !canManageRole(scope.role, role)) throw forbidden();
      if (role === "OWNER" && role !== member.role && status !== "ACTIVE") {
        throw new ApiError(409, "OWNER_MUST_BE_ACTIVE", "Activate this member before granting ownership.");
      }
      if (member.role === "OWNER" && member.status === "ACTIVE" && (role !== "OWNER" || status !== "ACTIVE")) {
        const owners = await db.tenantMembership.count({ where: { tenantId, role: "OWNER", status: "ACTIVE" } });
        if (owners <= 1) throw new ApiError(409, "LAST_OWNER", "This business must retain an active owner.");
      }
      if (role === member.role && status === member.status) {
        return db.tenantMembership.findUniqueOrThrow({ where: key, select: memberSelect });
      }
      const updated = await db.tenantMembership.update({ where: key, data: { role, status }, select: memberSelect });
      if (status !== "ACTIVE") {
        await db.userSession.updateMany({ where: { userId: target, activeTenantId: tenantId }, data: { activeTenantId: null } });
      }
      await auditTenant(db, actor, tenantId, status === "REMOVED" ? "MEMBER_REMOVED" : "MEMBER_CHANGED", {
        userId: target, previousRole: member.role, previousStatus: member.status, role, status,
        change: status !== member.status ? (status === "SUSPENDED" ? "SUSPENDED" : "REACTIVATED") : role !== member.role ? "ROLE_CHANGED" : "UPDATED",
        ...(reason ? { reason } : {}),
      });
      return updated;
    });
  }

  invitations(actor: TenantActor, tenantId: string, { cursor, limit }: PageQuery) {
    return this.scope.read(actor, tenantId, "members.invite", async (db, scope) => {
      const rows = await db.tenantInvitation.findMany({
        where: { tenantId, role: { in: scope.assignableRoles.filter((role) => role !== "OWNER") },
          ...(cursor ? { id: { gt: cursor } } : {}) },
        select: invitationSelect, take: limit + 1, orderBy: { id: "asc" },
      });
      return pageOf(rows.map(invitationInfo), limit, (row) => row.id);
    });
  }

  invite(actor: TenantActor, tenantId: string, email: string, role: Exclude<TenantRole, "OWNER">) {
    return this.scope.write(actor, tenantId, "members.invite", async (db, scope) => {
      if (!canManageRole(scope.role, role)) throw forbidden();
      const existing = await db.tenantMembership.findFirst({
        where: { tenantId, user: { email }, status: { not: "REMOVED" } }, select: { userId: true },
      });
      if (existing) throw new ApiError(409, "MEMBERSHIP_EXISTS", "This address already belongs to the business.");
      const key = { tenantId_email: { tenantId, email } };
      const prior = await db.tenantInvitation.findUnique({ where: key, select: { role: true } });
      if (prior && !canManageRole(scope.role, prior.role)) throw forbidden();

      const token = newToken();
      const data = {
        tokenHash: tokenHash(token), expiresAt: new Date(Date.now() + 72 * 3_600_000),
        invitedByUserId: actor.userId, role, status: "PENDING" as const, acceptedAt: null,
      };
      const invite = await db.tenantInvitation.upsert({
        where: key, create: { ...data, tenantId, email }, update: data, select: invitationSelect,
      });
      await auditTenant(db, actor, tenantId, prior ? "INVITATION_RESENT" : "MEMBER_INVITED", { invitationId: invite.id, role });
      const recipient = await db.user.findUnique({ where: { email }, select: { id: true } });
      if (recipient) await emitNotification(db, { eventKey: `invitation:${invite.id}:${recipient.id}`, tenantId, category: "TEAM", kind: "TEAM_INVITATION",
        title: `Invitation to ${scope.tenant.name}`, body: `You have been invited as ${role.toLowerCase()}.`, link: "/app/team", userIds: [recipient.id],
        email: { templateKey: "general", values: {} }, correlationId: actor.requestId });
      return { invitation: invitationInfo(invite), token };
    });
  }

  revoke(actor: TenantActor, tenantId: string, invitationId: string) {
    return this.scope.write(actor, tenantId, "members.invite", async (db, scope) => {
      const invite = await db.tenantInvitation.findFirst({ where: { id: invitationId, tenantId } });
      if (!invite) throw missing();
      if (!canManageRole(scope.role, invite.role)) throw forbidden();
      if (invite.status !== "PENDING") throw new ApiError(409, "INVITATION_NOT_PENDING", "This invitation is already closed.");
      await db.tenantInvitation.updateMany({ where: { id: invitationId, tenantId }, data: { status: "REVOKED" } });
      await auditTenant(db, actor, tenantId, "INVITATION_REVOKED", { invitationId });
    });
  }

  async accept(actor: TenantActor, token: string) {
    const digest = tokenHash(token);
    const candidate = await this.scope.db.tenantInvitation.findUnique({
      where: { tokenHash: digest }, select: { tenantId: true },
    });
    if (!candidate) throw invalidInvitation();
    return this.scope.db.$transaction(async (db) => {
      await lockTenant(db, candidate.tenantId);
      const user = await lockUser(db, actor.userId);
      await this.scope.sessions.requireActive(db, actor);
      if (!user?.emailVerifiedAt) {
        throw new ApiError(403, "EMAIL_VERIFICATION_REQUIRED", "Verify your email before accepting an invitation.");
      }
      const invite = await db.tenantInvitation.findFirst({
        where: { tenantId: candidate.tenantId, tokenHash: digest, email: user.email, status: { in: ["PENDING", "ACCEPTED"] } },
        include: { tenant: { select: { id: true, name: true, status: true } }, issuer: { select: { status: true, role: true } } },
      });
      if (!invite || invite.role === "OWNER" || invite.issuer.status !== "ACTIVE" ||
        !selectableTenant(invite.tenant.status) || !canManageRole(invite.issuer.role, invite.role) ||
        (invite.status === "PENDING" && invite.expiresAt <= new Date())) throw invalidInvitation();
      checkPermission(effectivePermissions(invite.issuer.role, invite.tenant.status), "members.invite");
      const membership = { tenantId: invite.tenantId, userId: actor.userId };
      const key = { tenantId_userId: membership };
      const current = await db.tenantMembership.findUnique({ where: key });
      if (invite.status === "ACCEPTED") {
        if (current?.status !== "ACTIVE" || current.role !== invite.role) throw invalidInvitation();
        return invite.tenant;
      }
      if (current && current.status !== "REMOVED") throw invalidInvitation();
      await db.tenantMembership.upsert({
        where: key, create: { ...membership, role: invite.role, status: "ACTIVE" },
        update: { role: invite.role, status: "ACTIVE" },
      });
      await db.tenantInvitation.updateMany({
        where: { id: invite.id, tenantId: invite.tenantId }, data: { status: "ACCEPTED", acceptedAt: new Date() },
      });
      await auditTenant(db, actor, invite.tenantId, "INVITATION_ACCEPTED", { invitationId: invite.id, role: invite.role });
      await emitNotification(db, { eventKey: `invitation-accepted:${invite.id}:${actor.userId}`, tenantId: invite.tenantId,
        category: "TEAM", kind: "TEAM_INVITATION_ACCEPTED", title: "Invitation accepted",
        body: `${user.email} joined ${invite.tenant.name}.`, link: "/app/team", userIds: [invite.invitedByUserId],
        email: { templateKey: "general", values: {} }, correlationId: actor.requestId });
      return invite.tenant;
    });
  }
}
