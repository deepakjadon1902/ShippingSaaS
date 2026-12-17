import { Bell, CheckCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { notificationsApi, type NotificationItem } from "../../services/notifications-api";
import { errorMessage } from "../auth/forms";

function ago(value: string) {
  const seconds = Math.max(0, Math.round((Date.now() - Date.parse(value)) / 1000));
  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.round(seconds / 60)}m ago`;
  if (seconds < 86_400) return `${Math.round(seconds / 3600)}h ago`;
  return new Date(value).toLocaleDateString("en-IN", { dateStyle: "medium" });
}

export function NotificationBell({ tenant }: { tenant: string }) {
  const [open, setOpen] = useState(false);
  const cache = useQueryClient();
  const count = useQuery({ queryKey: ["notifications", tenant, "count"], queryFn: ({ signal }) => notificationsApi.unread(tenant, signal), refetchInterval: 30_000 });
  const list = useQuery({ queryKey: ["notifications", tenant], queryFn: ({ signal }) => notificationsApi.list(tenant, signal), enabled: open });
  const read = useMutation({ mutationFn: (id: string) => notificationsApi.read(tenant, id), onSuccess: () => {
    void cache.invalidateQueries({ queryKey: ["notifications", tenant] });
  } });
  const readAll = useMutation({ mutationFn: () => notificationsApi.readAll(tenant), onSuccess: () => {
    void cache.invalidateQueries({ queryKey: ["notifications", tenant] });
  } });
  useEffect(() => { if (!open) return; const close = (event: MouseEvent) => { if (!(event.target as HTMLElement).closest(".notification-popover")) setOpen(false); }; document.addEventListener("click", close); return () => document.removeEventListener("click", close); }, [open]);
  const items: NotificationItem[] = list.data?.items ?? [];
  return <div className="notification-popover">
    <button className="portal-icon-button notification-trigger" aria-label={`Notifications${(count.data?.count ?? 0) > 0 ? `, ${count.data?.count} unread` : ""}`} aria-expanded={open} onClick={(event) => { event.stopPropagation(); setOpen((value) => !value); }}>
      <Bell size={19} aria-hidden />{(count.data?.count ?? 0) > 0 && <span className="notification-badge">{count.data!.count > 99 ? "99+" : count.data!.count}</span>}
    </button>
    {open && <section className="notification-panel" aria-label="Notifications">
      <header><div><strong>Notifications</strong><small>{count.data?.count ?? 0} unread</small></div><button className="notification-read-all" disabled={!count.data?.count || readAll.isPending} onClick={() => readAll.mutate()}><CheckCheck size={15} aria-hidden /> Mark all read</button></header>
      {list.isPending ? <p role="status">Loading notifications…</p> : list.error ? <p role="alert">{errorMessage(list.error)}</p> : items.length === 0 ? <p className="notification-empty">No notifications yet.</p> : <ul>{items.map((item) => <li key={item.id} className={item.readAt ? "" : "unread"}>
        {item.link ? <Link to={item.link} onClick={() => { if (!item.readAt) read.mutate(item.id); setOpen(false); }}><strong>{item.title}</strong><span>{item.body}</span><small>{item.category} · {ago(item.createdAt)}</small></Link> : <button onClick={() => { if (!item.readAt) read.mutate(item.id); }}><strong>{item.title}</strong><span>{item.body}</span><small>{item.category} · {ago(item.createdAt)}</small></button>}
      </li>)}</ul>}
      {items.length > 0 && <Link className="notification-preferences" to="/app/settings?section=notifications" onClick={() => setOpen(false)}>Notification preferences</Link>}
    </section>}
  </div>;
}

export function NotificationPreferences({ tenant }: { tenant: string }) {
  const query = useQuery({ queryKey: ["notification-preferences", tenant], queryFn: ({ signal }) => notificationsApi.preferences(tenant, signal) });
  const cache = useQueryClient();
  const update = useMutation({ mutationFn: (value: { category: string; inAppEnabled: boolean; emailEnabled: boolean }) => notificationsApi.setPreference(tenant, value), onSuccess: () => { void cache.invalidateQueries({ queryKey: ["notification-preferences", tenant] }); } });
  const categories = ["SHIPMENT", "ORDER", "FINANCIAL", "BILLING", "TEAM"];
  return <section className="portal-card notification-preference-card"><h2>Notification preferences</h2><p className="muted-copy">Security and account notifications are always enabled. Choose channels for optional business updates.</p>
    {query.isPending ? <p role="status">Loading notification preferences…</p> : query.error ? <p role="alert">{errorMessage(query.error)}</p> : <div className="notification-preferences-grid">{categories.map((category) => {
      const row = query.data?.find((item) => item.category === category);
      const inApp = row?.inAppEnabled ?? true; const email = row?.emailEnabled ?? true;
      return <fieldset key={category}><legend>{category[0] + category.slice(1).toLowerCase()} updates</legend><label><input type="checkbox" checked={inApp} onChange={(event) => update.mutate({ category, inAppEnabled: event.target.checked, emailEnabled: email })} /> In-app</label><label><input type="checkbox" checked={email} onChange={(event) => update.mutate({ category, inAppEnabled: inApp, emailEnabled: event.target.checked })} /> Email</label></fieldset>;
    })}</div>}
  </section>;
}
