import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { platformNotificationsApi, type PlatformDelivery } from "@/services/platform-notifications-api";
import { isUnauthorized } from "../portal/guards";
import { PortalFailure } from "../portal/PortalShell";

const dateFormat = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" });

function stateLabel(state: string) { return state.toLowerCase().replaceAll("_", " "); }

export function AdminCommunications() {
  const cache = useQueryClient();
  const [retrying, setRetrying] = useState<string | null>(null);
  const summary = useQuery({ queryKey: ["platform", "communications", "summary"], queryFn: ({ signal }) => platformNotificationsApi.summary(signal), gcTime: 0 });
  const list = useInfiniteQuery({ queryKey: ["platform", "communications"], initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) => platformNotificationsApi.deliveries(signal, pageParam), getNextPageParam: (page) => page.nextCursor ?? undefined, gcTime: 0 });
  const retry = useMutation({ mutationFn: (id: string) => platformNotificationsApi.retry(id), onSuccess: () => {
    void cache.invalidateQueries({ queryKey: ["platform", "communications"] });
  }, onSettled: () => setRetrying(null) });
  const rows = list.data?.pages.flatMap((page) => page.items) ?? [];
  const error = summary.error ?? list.error;
  if (error) {
    if (isUnauthorized(error)) return <PortalFailure error={error} />;
    return <PortalFailure error={error} retry={() => { void summary.refetch(); void list.refetch(); }} />;
  }
  const counts = summary.data?.deliveries ?? {};
  return <div className="onboarding-space">
    <section className="portal-card"><div className="financial-summary-grid">
      <div><small>Notification events</small><strong>{summary.data?.events ?? "—"}</strong></div>
      {Object.entries(counts).map(([state, count]) => <div key={state}><small>{stateLabel(state)}</small><strong>{count}</strong></div>)}
    </div></section>
    <section className="portal-card"><h2>Communication delivery history</h2>
      {list.isPending ? <p role="status">Loading delivery history…</p> : rows.length === 0 ? <p>No notification emails have been queued.</p> : <div className="portal-table-wrap">
        <table className="portal-table"><caption className="sr-only">Notification email delivery history</caption><thead><tr><th>Recipient</th><th>Business</th><th>State</th><th>Attempts</th><th>Created</th><th>Action</th></tr></thead>
          <tbody>{rows.map((row: PlatformDelivery) => <tr key={row.id}><th scope="row">{row.recipient}</th><td>{row.tenant?.name ?? "Platform"}</td><td><span className="shipping-tag">{stateLabel(row.state)}</span>{row.lastError && <small className="portal-muted"> {row.lastError}</small>}</td><td>{row.attempts}</td><td>{dateFormat.format(new Date(row.createdAt))}</td><td>{["FAILED", "UNKNOWN"].includes(row.state) && <button className="shipping-button secondary" disabled={retry.isPending && retrying === row.id} onClick={() => { setRetrying(row.id); retry.mutate(row.id); }}>{retry.isPending && retrying === row.id ? "Queueing…" : "Retry"}</button>}</td></tr>)}</tbody>
        </table></div>}
      {list.hasNextPage && <button className="shipping-button secondary" disabled={list.isFetchingNextPage} onClick={() => { void list.fetchNextPage(); }}>Load more deliveries</button>}
    </section>
  </div>;
}
