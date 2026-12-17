import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router";
import { useState } from "react";
import { ApiError } from "@/services/api-client";
import { supportApi, supportPriorities, supportSeverities, supportStatuses, type SupportCase } from "@/services/support-api";
import type { TenantContext } from "@/services/tenant-api";
import { isUnauthorized } from "../portal/guards";
import { PortalFailure, PortalMessage } from "../portal/PortalShell";

const labels: Record<string, string> = {
  OPEN: "Open", TRIAGED: "Triaged", IN_PROGRESS: "In progress", WAITING_FOR_MERCHANT: "Waiting for you",
  WAITING_FOR_INTERNAL_TEAM: "Waiting internally", RESOLVED: "Resolved", CLOSED: "Closed",
  LOW: "Low", NORMAL: "Normal", HIGH: "High", URGENT: "Urgent", CRITICAL: "Critical",
};
const date = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" });

function ErrorState({ error, retry }: { error: unknown; retry?: () => void }) {
  if (isUnauthorized(error)) return <PortalMessage title="Sign in required"><p>Your session has ended.</p></PortalMessage>;
  return <PortalFailure error={error instanceof Error ? error : new Error("The support request could not be loaded.")} retry={retry} />;
}

function CreateForm({ tenantId, onCreated }: { tenantId: string; onCreated: (id: string) => void }) {
  const [error, setError] = useState<unknown>();
  const create = useMutation({ mutationFn: async (data: Record<string, string>) => supportApi.create(tenantId, {
    subject: data.subject ?? "", description: data.description ?? "", category: data.category ?? "GENERAL", subcategory: data.subcategory || undefined,
    priority: (data.priority ?? "NORMAL") as typeof supportPriorities[number], severity: (data.severity ?? "NORMAL") as typeof supportSeverities[number],
    relatedOrderId: data.relatedOrderId || undefined, relatedAwb: data.relatedAwb || undefined,
  }, crypto.randomUUID()), onSuccess: (row) => onCreated(row.id), onError: setError });
  const errorMessage = error instanceof ApiError ? error.message : "The request could not be created.";
  return <section className="portal-card">
    <h2>Open a support request</h2><p className="portal-muted">Share the problem and a safe reference such as an order ID or AWB. Do not include passwords or payment secrets.</p>
    {Boolean(error) && <p className="portal-error" role="alert">{errorMessage}</p>}
    <form className="onboarding-form" onSubmit={(event) => { event.preventDefault(); const data = Object.fromEntries(new FormData(event.currentTarget).entries()) as Record<string, string>; create.mutate(data); }}>
      <label>Subject<input name="subject" required minLength={3} maxLength={180} /></label>
      <label>Category<select name="category" defaultValue="GENERAL"><option>GENERAL</option><option>ORDER</option><option>SHIPMENT</option><option>TRACKING</option><option>BILLING</option><option>COURIER</option><option>ACCOUNT</option></select></label>
      <label>Priority<select name="priority" defaultValue="NORMAL">{supportPriorities.map((value) => <option key={value} value={value}>{labels[value]}</option>)}</select></label>
      <label>Severity<select name="severity" defaultValue="NORMAL">{supportSeverities.map((value) => <option key={value} value={value}>{labels[value]}</option>)}</select></label>
      <label>Order ID (optional)<input name="relatedOrderId" inputMode="text" /></label>
      <label>AWB (optional)<input name="relatedAwb" maxLength={96} /></label>
      <label className="onboarding-wide">Description<textarea name="description" required minLength={10} maxLength={10000} rows={6} /></label>
      <button className="shipping-button" disabled={create.isPending}>{create.isPending ? "Opening…" : "Open request"}</button>
    </form>
  </section>;
}

function CaseRow({ row }: { row: SupportCase }) {
  return <Link className="portal-card support-case-row" to={`/app/support/${row.id}`}>
    <div><strong>{row.reference}</strong><span className="shipping-tag">{labels[row.status]}</span><span className="shipping-tag">{labels[row.priority]}</span></div>
    <h3>{row.subject}</h3><p>{row.category} · Updated {date.format(new Date(row.updatedAt))}</p>
  </Link>;
}

export function SupportWorkspace({ context }: { context: TenantContext }) {
  const [filters, setFilters] = useState<{ status?: typeof supportStatuses[number]; priority?: typeof supportPriorities[number] }>({});
  const list = useQuery({ queryKey: ["support", context.tenant.id, filters], queryFn: ({ signal }) => supportApi.list(context.tenant.id, signal, filters), gcTime: 0 });
  const [createdId, setCreatedId] = useState<string>();
  if (list.error) return <ErrorState error={list.error} retry={() => { void list.refetch(); }} />;
  if (createdId) return <SupportDetail tenantId={context.tenant.id} caseId={createdId} />;
  return <div className="support-space">
    <CreateForm tenantId={context.tenant.id} onCreated={setCreatedId} />
    <section className="portal-card">
      <div className="portal-section-heading"><div><h2>Your support requests</h2><p className="portal-muted">Only requests belonging to this business are shown.</p></div>
        <form className="inline-filter" onSubmit={(event) => { event.preventDefault(); const data = new FormData(event.currentTarget); setFilters({ status: (String(data.get("status")) || undefined) as typeof supportStatuses[number] | undefined, priority: (String(data.get("priority")) || undefined) as typeof supportPriorities[number] | undefined }); }}>
          <select name="status" defaultValue=""><option value="">All statuses</option>{supportStatuses.map((value) => <option key={value} value={value}>{labels[value]}</option>)}</select>
          <select name="priority" defaultValue=""><option value="">All priorities</option>{supportPriorities.map((value) => <option key={value} value={value}>{labels[value]}</option>)}</select><button className="shipping-button secondary">Filter</button>
        </form>
      </div>
      {list.isPending ? <p role="status">Loading support requests…</p> : list.data.items.length === 0 ? <p>No support requests yet.</p> : <div className="support-case-list">{list.data.items.map((row) => <CaseRow key={row.id} row={row} />)}</div>}
    </section>
  </div>;
}

export function SupportDetail({ tenantId, caseId }: { tenantId: string; caseId: string }) {
  const client = useQueryClient();
  const row = useQuery({ queryKey: ["support", tenantId, caseId], queryFn: ({ signal }) => supportApi.get(tenantId, caseId, signal), gcTime: 0 });
  const [body, setBody] = useState("");
  const [reopenReason, setReopenReason] = useState("");
  const reply = useMutation({ mutationFn: () => supportApi.reply(tenantId, caseId, { body, expectedRevision: row.data?.revision ?? 0 }), onSuccess: () => { setBody(""); void client.invalidateQueries({ queryKey: ["support", tenantId, caseId] }); } });
  const reopen = useMutation({ mutationFn: () => supportApi.reopen(tenantId, caseId, { reason: reopenReason, expectedRevision: row.data?.revision ?? 0 }), onSuccess: () => { setReopenReason(""); void client.invalidateQueries({ queryKey: ["support", tenantId, caseId] }); } });
  if (row.error) return <ErrorState error={row.error} retry={() => { void row.refetch(); }} />;
  if (row.isPending) return <p role="status">Loading support request…</p>;
  const item = row.data;
  return <div className="support-space"><Link className="onboarding-link" to="/app/support">Back to support requests</Link>
    <section className="portal-card"><div className="portal-section-heading"><div><p className="eyebrow">{item.reference}</p><h2>{item.subject}</h2><p>{labels[item.status]} · {labels[item.priority]} · {item.category}</p></div><span className="shipping-tag">{labels[item.severity]}</span></div>
      <p className="support-description">{item.description}</p>
      <dl className="portal-details"><div><dt>Created</dt><dd>{date.format(new Date(item.createdAt))}</dd></div><div><dt>Assigned support</dt><dd>{item.assignee?.name ?? "Not assigned"}</dd></div>{item.relatedAwb && <div><dt>AWB</dt><dd>{item.relatedAwb}</dd></div>}</dl>
    </section>
    <section className="portal-card"><h3>Conversation</h3><div className="support-thread">{item.messages.map((message) => <article key={message.id} className="support-message"><strong>{message.author.name}</strong><time>{date.format(new Date(message.createdAt))}</time><p>{message.body}</p></article>)}</div>
      {item.status !== "CLOSED" && <form onSubmit={(event) => { event.preventDefault(); if (body.trim()) reply.mutate(); }}><label>Reply<textarea value={body} onChange={(event) => setBody(event.target.value)} rows={4} maxLength={10000} required /></label><button className="shipping-button" disabled={reply.isPending}>Send reply</button></form>}
      {(item.status === "RESOLVED" || item.status === "CLOSED") && <form className="support-reopen" onSubmit={(event) => { event.preventDefault(); reopen.mutate(); }}><label>Reopen reason<textarea value={reopenReason} onChange={(event) => setReopenReason(event.target.value)} minLength={3} maxLength={300} required /></label><button className="shipping-button secondary" disabled={reopen.isPending}>Reopen request</button></form>}
      {(reply.error || reopen.error) && <p className="portal-error" role="alert">{(reply.error ?? reopen.error) instanceof ApiError ? (reply.error ?? reopen.error as ApiError).message : "The support action failed."}</p>}
    </section>
  </div>;
}
