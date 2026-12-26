import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { platformAccessApi } from "@/services/platform-access-api";
import { isUnauthorized } from "./guards";
import { PortalFailure } from "./PortalShell";

const dateFormat = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" });
const roleNames = { SUPER_ADMIN: "Super administrator", SUPPORT_ADMIN: "Support administrator" } as const;

export function PlatformAccess({ canManage }: { canManage: boolean }) {
  const cache = useQueryClient(); const [query, setQuery] = useState("");
  const users = useInfiniteQuery({ queryKey: ["platform", "access", "users", query], initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) => platformAccessApi.users(signal, pageParam, query), getNextPageParam: (page) => page.nextCursor ?? undefined,
    gcTime: 0, refetchOnMount: "always", refetchOnWindowFocus: "always" });
  const invitations = useInfiniteQuery({ queryKey: ["platform", "access", "invitations"], initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) => platformAccessApi.invitations(signal, pageParam), getNextPageParam: (page) => page.nextCursor ?? undefined, gcTime: 0 });
  const audit = useInfiniteQuery({ queryKey: ["platform", "access", "audit"], initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) => platformAccessApi.audit(signal, pageParam), getNextPageParam: (page) => page.nextCursor ?? undefined, gcTime: 0 });
  const change = useMutation({ mutationFn: ({ id, role }: { id: string; role: "SUPER_ADMIN" | "SUPPORT_ADMIN" | null }) => platformAccessApi.setRole(id, role), onSuccess: () => { void cache.invalidateQueries({ queryKey: ["platform", "access"] }); } });
  const error = users.error ?? invitations.error ?? audit.error;
  if (error) { if (isUnauthorized(error)) return <PortalFailure error={error} />; return <PortalFailure error={error} retry={() => { void users.refetch(); void invitations.refetch(); void audit.refetch(); }} />; }
  const rows = users.data?.pages.flatMap((page) => page.items) ?? [];
  const invites = invitations.data?.pages.flatMap((page) => page.items) ?? [];
  const history = audit.data?.pages.flatMap((page) => page.items) ?? [];
  return <div className="onboarding-space">
    <section className="portal-card"><div className="portal-card-heading"><div><h2>Platform users</h2><p>All accounts registered in the database used by this application, including users without a tenant yet.</p></div><button type="button" className="shipping-button secondary" disabled={users.isFetching} onClick={() => { void users.refetch(); }}>{users.isFetching ? "Refreshing…" : "Refresh users"}</button></div><form className="onboarding-filter" onSubmit={(event) => { event.preventDefault(); setQuery(String(new FormData(event.currentTarget).get("q") ?? "").trim()); }}><label>Search name or email<input name="q" type="search" defaultValue={query} maxLength={120} /></label><button className="shipping-button">Search</button></form>
      {users.isPending ? <p role="status">Loading platform users…</p> : rows.length === 0 ? <p>No platform users match this search.</p> : <div className="portal-table-wrap"><table className="portal-table"><caption className="sr-only">Platform users and business access</caption><thead><tr><th>User</th><th>Platform role</th><th>Business memberships</th><th>Action</th></tr></thead><tbody>{rows.map((row) => <tr key={row.id}><th scope="row"><span>{row.name}</span><small className="portal-muted">{row.email}</small></th><td>{row.platformRole ? roleNames[row.platformRole.role] : "No platform role"}</td><td>{row.tenantMemberships.length === 0 ? "None" : row.tenantMemberships.map((membership) => `${membership.tenant.name} (${membership.role}, ${membership.status.toLowerCase()})`).join(" · ")}</td><td>{canManage && <select aria-label={`Platform role for ${row.email}`} value={row.platformRole?.role ?? "NONE"} disabled={change.isPending} onChange={(event) => { const value = event.target.value; change.mutate({ id: row.id, role: value === "NONE" ? null : value as "SUPER_ADMIN" | "SUPPORT_ADMIN" }); }}><option value="NONE">No platform role</option><option value="SUPPORT_ADMIN">Support administrator</option><option value="SUPER_ADMIN">Super administrator</option></select>}</td></tr>)}</tbody></table></div>}
      {users.hasNextPage && <button className="shipping-button secondary" disabled={users.isFetchingNextPage} onClick={() => { void users.fetchNextPage(); }}>Load more users</button>}
    </section>
    <section className="portal-card"><h2>Invitation status</h2>{invitations.isPending ? <p role="status">Loading invitations…</p> : invites.length === 0 ? <p>No invitations are recorded.</p> : <div className="portal-table-wrap"><table className="portal-table"><caption className="sr-only">Platform invitation status</caption><thead><tr><th>Email</th><th>Business</th><th>Role</th><th>Status</th><th>Expires</th></tr></thead><tbody>{invites.map((row) => <tr key={row.id}><th scope="row">{row.email}</th><td>{row.tenant.name}</td><td>{row.role}</td><td>{row.status}</td><td>{dateFormat.format(new Date(row.expiresAt))}</td></tr>)}</tbody></table></div>}{invitations.hasNextPage && <button className="shipping-button secondary" disabled={invitations.isFetchingNextPage} onClick={() => { void invitations.fetchNextPage(); }}>Load more invitations</button>}</section>
    <section className="portal-card"><h2>Access history</h2>{audit.isPending ? <p role="status">Loading access history…</p> : history.length === 0 ? <p>No membership or invitation changes are recorded.</p> : <div className="portal-table-wrap"><table className="portal-table"><caption className="sr-only">Platform access history</caption><thead><tr><th>Action</th><th>Business</th><th>Actor</th><th>Date</th></tr></thead><tbody>{history.map((row) => <tr key={row.id}><th scope="row">{row.action.replaceAll("_", " ").toLowerCase()}</th><td>{row.tenant.name}</td><td>{row.actor?.name ?? "System"}</td><td>{dateFormat.format(new Date(row.createdAt))}</td></tr>)}</tbody></table></div>}{audit.hasNextPage && <button className="shipping-button secondary" disabled={audit.isFetchingNextPage} onClick={() => { void audit.fetchNextPage(); }}>Load more history</button>}</section>
  </div>;
}
