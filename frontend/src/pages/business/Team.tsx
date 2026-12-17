import { useState } from "react";
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { tenantApi, type TeamMember, type TenantContext, roles, type TenantRole } from "@/services/tenant-api";
import { AuthField, errorMessage, Notice, Submit, useAuthForm } from "../auth/forms";
import { Allowed, BusinessError, detailQuery, Panel, roleNames, selectStyle } from "./shared";

const memberStatus = { ACTIVE: "Active", SUSPENDED: "Suspended", REMOVED: "Removed" };
const inviteStatus = { PENDING: "Pending", ACCEPTED: "Accepted", REVOKED: "Revoked", EXPIRED: "Expired" };
const permissionHelp = [
  ["Owner", "Full business and team control. Ownership cannot be removed or self-demoted."],
  ["Manager", "Can manage eligible operator/viewer access and business settings."],
  ["Operator", "Can perform assigned operational work without team administration."],
  ["Viewer", "Read-only access to the business areas granted to the role."],
] as const;

function MemberActions({ row, context, refresh }: { row: TeamMember; context: TenantContext; refresh: () => Promise<void> }) {
  const [role, setRole] = useState(row.role);
  const [confirmRemoval, setConfirmRemoval] = useState(false);
  const id = context.tenant.id;
  const change = useMutation({
    mutationFn: (changes: { role?: TenantRole; status?: "ACTIVE" | "SUSPENDED" }) =>
      tenantApi.changeMember(id, row.userId, changes),
    onSettled: refresh,
  });
  const remove = useMutation({
    mutationFn: () => tenantApi.removeMember(id, row.userId),
    onSuccess: () => { setConfirmRemoval(false); },
    onSettled: refresh,
  });
  const busy = change.isPending || remove.isPending;
  if (!context.assignableRoles.includes(row.role) || (row.userId === context.userId && row.role === "OWNER")) return null;
  return <div className="mt-3 space-y-2">
    <Allowed context={context} permission="members.update">
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-xs text-slate-300">Role for {row.user.name}
          <select className={`mt-1 ${selectStyle}`} value={role} disabled={busy}
            onChange={(event) => setRole(roles.parse(event.target.value))}>
            {context.assignableRoles.map((option) => <option key={option} value={option}>{roleNames[option]}</option>)}
          </select>
        </label>
        <Button variant="outline" disabled={busy || role === row.role} onClick={() => change.mutate({ role })}>Save role</Button>
        <Button variant="outline" disabled={busy}
          onClick={() => change.mutate({ status: row.status === "ACTIVE" ? "SUSPENDED" : "ACTIVE" })}>
          {row.status === "ACTIVE" ? "Suspend" : "Reactivate"}
        </Button>
      </div>
    </Allowed>
    <Allowed context={context} permission="members.remove">
      {confirmRemoval ? <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-slate-300">Remove {row.user.name} from this business?</span>
        <Button variant="outline" disabled={busy} onClick={() => remove.mutate()}>Confirm removal</Button>
        <Button variant="outline" disabled={busy} onClick={() => setConfirmRemoval(false)}>Keep member</Button>
      </div> : <Button variant="outline" disabled={busy} onClick={() => setConfirmRemoval(true)}>Remove member</Button>}
    </Allowed>
    {change.error && <Notice error>{errorMessage(change.error)}</Notice>}
    {remove.error && <Notice error>{errorMessage(remove.error)}</Notice>}
  </div>;
}

export function Team({ context }: { context: TenantContext }) {
  const id = context.tenant.id;
  const client = useQueryClient();
  const team = useInfiniteQuery({
    queryKey: [...detailQuery(id), "members"], initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) => tenantApi.members(id, signal, pageParam),
    getNextPageParam: (page) => page.nextCursor ?? undefined, gcTime: 0, refetchOnWindowFocus: true,
  });
  const history = useInfiniteQuery({
    queryKey: [...detailQuery(id), "audit"], enabled: context.permissions.includes("audit.read"), initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) => tenantApi.audit(id, signal, pageParam), getNextPageParam: (page) => page.nextCursor ?? undefined, gcTime: 0,
  });
  const auditRows = history.data?.pages.flatMap((page) => page.items) ?? [];
  return <Panel title="Team members">
    <div className="mb-4 rounded-lg border border-slate-700 bg-slate-900/40 p-3"><h3 className="font-semibold">Role access</h3><ul className="mt-2 space-y-1 text-sm text-slate-300">{permissionHelp.map(([role, description]) => <li key={role}><strong className="text-white">{role}:</strong> {description}</li>)}</ul></div>
    {team.error ? <BusinessError error={team.error} onRetry={() => { void team.refetch(); }} /> : team.isPending
      ? <Notice>Loading team members…</Notice> : <ul className="divide-y divide-slate-700">
        {team.data.pages.flatMap((page) => page.items).map((member) => <li key={member.userId} className="py-3">
          <p className="break-words font-semibold">{member.user.name}</p>
          <p className="break-all text-sm text-slate-300">{member.user.email}</p>
          <p className="text-sm text-slate-300">{roleNames[member.role]} · {memberStatus[member.status]}</p>
          <MemberActions key={`${member.userId}:${member.role}`} row={member} context={context}
            refresh={() => client.invalidateQueries({ queryKey: detailQuery(id) })} />
        </li>)}
      </ul>}
    {team.hasNextPage && <Button variant="outline" disabled={team.isFetchingNextPage}
      onClick={() => { void team.fetchNextPage(); }}>Load more members</Button>}
    {context.permissions.includes("audit.read") && <div className="mt-6 border-t border-slate-700 pt-4"><h3 className="font-semibold">Access history</h3>{history.error ? <BusinessError error={history.error} onRetry={() => { void history.refetch(); }} /> : history.isPending ? <Notice>Loading access historyâ€¦</Notice> : auditRows.length === 0 ? <p className="mt-2 text-sm text-slate-300">No access changes have been recorded.</p> : <ul className="mt-2 divide-y divide-slate-700">{auditRows.map((row) => <li key={row.id} className="py-2 text-sm"><strong>{row.action.replaceAll("_", " ").toLowerCase()}</strong><span className="ml-2 text-slate-400">{row.actor?.name ?? "System"} Â· {new Date(row.createdAt).toLocaleString()}</span></li>)}</ul>}{history.hasNextPage && <Button variant="outline" disabled={history.isFetchingNextPage} onClick={() => { void history.fetchNextPage(); }}>Load more history</Button>}</div>}
  </Panel>;
}

export function Invitations({ context }: { context: TenantContext }) {
  const id = context.tenant.id;
  const client = useQueryClient();
  const queryKey = [...detailQuery(id), "invitations"];
  const history = useInfiniteQuery({
    queryKey, initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) => tenantApi.invitations(id, signal, pageParam),
    getNextPageParam: (page) => page.nextCursor ?? undefined, gcTime: 0, refetchOnWindowFocus: true,
  });
  const availableRoles = context.assignableRoles.filter((role) => role !== "OWNER");
  const [link, setLink] = useState("");
  const [copyStatus, setCopyStatus] = useState("");
  const [role, setRole] = useState<TenantRole>("VIEWER");
  const form = useAuthForm({ email: "" });
  const revoke = useMutation({
    mutationFn: (invitationId: string) => tenantApi.revokeInvitation(id, invitationId),
    onSuccess: async () => {
      setLink("");
      setCopyStatus("");
      await client.invalidateQueries({ queryKey });
    },
  });
  const invites = history.data?.pages.flatMap((page) => page.items) ?? [];
  return <Panel title="Invitations">
    <div className="space-y-4">
      <form className="space-y-3" onSubmit={form.submit(async ({ email }) => {
        setLink("");
        setCopyStatus("");
        const result = await tenantApi.invite(id, { email, role });
        setLink(`${window.location.origin}/accept-invitation#token=${result.token}`);
        form.reset();
        await client.invalidateQueries({ queryKey });
      })}>
        {form.error && <Notice error>{form.error}</Notice>}
        <AuthField label="Invitee email" type="email" autoComplete="off" required maxLength={254}
          error={form.formState.errors.email?.message} field={form.register("email")} />
        <label className="block text-sm font-medium">Invitation role
          <select className={`mt-1.5 ${selectStyle}`} value={role}
            onChange={(event) => setRole(roles.parse(event.target.value))}>
            {availableRoles.map((option) => <option key={option} value={option}>{roleNames[option]}</option>)}
          </select>
        </label>
        <Submit busy={form.formState.isSubmitting}>Create invitation</Submit>
      </form>
      {link && <div className="space-y-2 rounded-lg border border-teal-800 bg-teal-950/30 p-3">
        <label className="block text-sm font-semibold">Invitation link
          <input className={`mt-1.5 ${selectStyle}`} value={link} readOnly onFocus={(event) => event.currentTarget.select()} />
        </label>
        <Button variant="outline" onClick={() => {
          void navigator.clipboard.writeText(link).then(() => setCopyStatus("Link copied.")).catch(() =>
            setCopyStatus("Select the link to copy it."));
        }}>Copy link</Button>
        {copyStatus && <p role="status" className="text-sm text-slate-300">{copyStatus}</p>}
      </div>}
      {revoke.error && <Notice error>{errorMessage(revoke.error)}</Notice>}
      {history.error ? <BusinessError error={history.error} onRetry={() => { void history.refetch(); }} />
        : history.isPending ? <Notice>Loading invitations…</Notice>
          : invites.length === 0 ? <p className="text-sm text-slate-300">No invitations have been created.</p>
            : <ul className="divide-y divide-slate-700">
          {invites.map((invite) => <li key={invite.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
            <div>
              <p className="break-all text-sm font-semibold">{invite.email}</p>
              <p className="text-xs text-slate-300">{roleNames[invite.role]} · {inviteStatus[invite.status]}</p>
              {invite.status === "PENDING" && <p className="text-xs text-slate-400">
                Expires {new Date(invite.expiresAt).toLocaleString()}
              </p>}
            </div>
            {invite.status === "PENDING" && <Button variant="outline" disabled={revoke.isPending}
              onClick={() => revoke.mutate(invite.id)}>Revoke invitation</Button>}
          </li>)}
        </ul>}
      {history.hasNextPage && <Button variant="outline" disabled={history.isFetchingNextPage}
        onClick={() => { void history.fetchNextPage(); }}>Load more invitations</Button>}
    </div>
  </Panel>;
}
