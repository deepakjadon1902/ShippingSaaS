import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { operationsApi, operationKinds, operationStates, type OperationJob, type OperationFilters } from "@/services/operations-api";
import { errorMessage } from "../auth/forms";
import { isUnauthorized } from "../portal/guards";
import { PortalFailure } from "../portal/PortalShell";

const dateTime = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" });
const label = (value: string) => value.replaceAll("_", " ").toLowerCase().replace(/(^|\s)\S/g, (letter) => letter.toUpperCase());
const safeRetryKinds = new Set(["ORDER_IMPORT", "COURIER_QUOTE", "COURIER_HEALTH", "TRACKING_POLL", "TRACKING_WEBHOOK", "LABEL_GENERATE",
  "FINANCIAL_RECONCILIATION", "FINANCIAL_IMPORT", "FINANCIAL_STALE", "NOTIFICATION_DISPATCH", "EMAIL_DELIVERY", "EMAIL_STALE", "LIFECYCLE"]);
const ambiguousKinds = new Set(["CHECKOUT", "WEBHOOK", "COURIER_OPERATION"]);

function countFor(counts: Record<string, number>, state: string) {
  return Object.entries(counts).filter(([key]) => key.endsWith(`:${state}`)).reduce((total, [, value]) => total + value, 0);
}

function JobRow({ row, selected, onSelect, canRetry, canCancel, action, pending }: { row: OperationJob; selected: boolean; onSelect: () => void;
  canRetry: boolean; canCancel: boolean; action: (kind: "retry" | "requeue" | "cancel") => void; pending: boolean }) {
  const retryAllowed = safeRetryKinds.has(row.kind) && !ambiguousKinds.has(row.kind) && ["DEAD", "DEAD_LETTER", "FAILED"].includes(row.state);
  const cancelAllowed = ["QUEUED", "RETRY_WAIT", "FAILED"].includes(row.state);
  return <tr className={selected ? "operations-selected" : undefined}>
    <th scope="row"><button className="table-link" onClick={onSelect}>{label(row.kind)}</button><small className="portal-muted">{row.id}</small></th>
    <td>{label(row.state)}</td><td>{row.queue}</td><td>{row.attempts}/{row.maxAttempts}</td><td>{dateTime.format(new Date(row.runAt))}</td>
    <td>{row.lastError ? label(row.lastError) : "—"}</td>
    <td className="operations-actions">{canRetry && retryAllowed && <button className="shipping-button secondary" disabled={pending}
      onClick={() => action(row.state === "DEAD_LETTER" ? "requeue" : "retry")}>{row.state === "DEAD_LETTER" ? "Requeue" : "Retry"}</button>}
      {canCancel && cancelAllowed && <button className="shipping-button secondary" disabled={pending} onClick={() => action("cancel")}>Cancel</button>}</td>
  </tr>;
}

export function OperationsWorkspace({ permissions }: { permissions: string[] }) {
  const cache = useQueryClient();
  const canRetry = permissions.includes("operations.jobs.retry");
  const canCancel = permissions.includes("operations.jobs.cancel");
  const canSchedules = permissions.includes("operations.schedules.manage");
  const [filters, setFilters] = useState<OperationFilters>({});
  const [selectedId, setSelectedId] = useState<string>();
  const summary = useQuery({ queryKey: ["platform", "operations", "summary"], queryFn: ({ signal }) => operationsApi.summary(signal), gcTime: 0 });
  const jobs = useInfiniteQuery({ queryKey: ["platform", "operations", "jobs", filters], initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) => operationsApi.jobs(signal, pageParam, filters), getNextPageParam: (page) => page.nextCursor ?? undefined, gcTime: 0 });
  const schedules = useInfiniteQuery({ queryKey: ["platform", "operations", "schedules"], initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) => operationsApi.schedules(signal, pageParam), getNextPageParam: (page) => page.nextCursor ?? undefined, gcTime: 0 });
  const detail = useQuery({ queryKey: ["platform", "operations", "job", selectedId], queryFn: ({ signal }) => operationsApi.detail(selectedId!, signal), enabled: Boolean(selectedId), gcTime: 0 });
  const action = useMutation({ mutationFn: ({ kind, id }: { kind: "retry" | "requeue" | "cancel"; id: string }) => operationsApi[kind](id),
    onSuccess: async () => { await Promise.all([cache.invalidateQueries({ queryKey: ["platform", "operations"] }), detail.refetch()]); } });
  const toggle = useMutation({ mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) => operationsApi.setSchedule(id, enabled),
    onSuccess: () => { void cache.invalidateQueries({ queryKey: ["platform", "operations", "schedules"] }); } });
  const error = summary.error ?? jobs.error ?? schedules.error;
  if (error) { if (isUnauthorized(error)) return <PortalFailure error={error} />; return <PortalFailure error={error} retry={() => { void summary.refetch(); void jobs.refetch(); }} />; }
  const rows = jobs.data?.pages.flatMap((page) => page.items) ?? [];
  const scheduleRows = schedules.data?.pages.flatMap((page) => page.items) ?? [];
  const submitFilters = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); const form = new FormData(event.currentTarget);
    setFilters({ state: String(form.get("state") ?? ""), kind: String(form.get("kind") ?? ""), queue: String(form.get("queue") ?? ""), q: String(form.get("q") ?? "").trim() });
  };
  const runAction = (row: OperationJob, kind: "retry" | "requeue" | "cancel") => {
    const message = kind === "cancel" ? "Cancel this queued job?" : kind === "requeue" ? "Requeue this dead-letter job after review?" : "Retry this job?";
    if (window.confirm(message)) action.mutate({ kind, id: row.id });
  };
  return <div className="onboarding-space">
    {summary.data && <section className="operations-summary" aria-label="Queue summary">
      {[["Pending", countFor(summary.data.counts, "QUEUED") + countFor(summary.data.counts, "RETRY_WAIT")], ["Running", countFor(summary.data.counts, "RUNNING")],
        ["Failed", countFor(summary.data.counts, "FAILED")], ["Dead letter", countFor(summary.data.counts, "DEAD") + countFor(summary.data.counts, "DEAD_LETTER")], ["Stalled", summary.data.stalled]].map(([name, value]) =>
          <div className="portal-card operations-metric" key={name}><span>{name}</span><strong>{value}</strong></div>)}
    </section>}
    <form className="portal-card onboarding-filter" onSubmit={submitFilters}>
      <label>Job or correlation ID<input name="q" type="search" maxLength={120} /></label>
      <label>State<select name="state"><option value="">All states</option>{operationStates.options.map((value) => <option value={value} key={value}>{label(value)}</option>)}</select></label>
      <label>Job type<select name="kind"><option value="">All job types</option>{operationKinds.options.map((value) => <option value={value} key={value}>{label(value)}</option>)}</select></label>
      <label>Queue<select name="queue"><option value="">All queues</option><option value="GENERAL">General</option><option value="TRACKING">Tracking</option></select></label>
      <button className="shipping-button">Apply filters</button>
    </form>
    {action.error && <p role="alert" className="portal-error">{errorMessage(action.error)}</p>}
    {action.isSuccess && <p role="status">Operational action accepted and audited.</p>}
    <section className="portal-card"><h2>Background jobs</h2>{jobs.isPending ? <p role="status">Loading jobs…</p> : rows.length === 0 ? <p>No jobs match these filters.</p> : <div className="portal-table-wrap">
      <table className="portal-table"><caption className="sr-only">Background jobs</caption><thead><tr><th>Job</th><th>State</th><th>Queue</th><th>Attempts</th><th>Run at</th><th>Error</th><th>Actions</th></tr></thead>
        <tbody>{rows.map((row) => <JobRow key={row.id} row={row} selected={selectedId === row.id} onSelect={() => setSelectedId(row.id)} canRetry={canRetry} canCancel={canCancel} action={(kind) => runAction(row, kind)} pending={action.isPending} />)}</tbody>
      </table></div>}
      {jobs.hasNextPage && <button className="shipping-button secondary" disabled={jobs.isFetchingNextPage} onClick={() => { void jobs.fetchNextPage(); }}>Load more jobs</button>}
    </section>
    {selectedId && <section className="portal-card" aria-label="Job details"><h2>Job details</h2>{detail.isPending ? <p role="status">Loading job details…</p> : detail.data && <>
      <dl className="operations-detail"><div><dt>Job ID</dt><dd>{detail.data.id}</dd></div><div><dt>Correlation ID</dt><dd>{detail.data.correlationId}</dd></div><div><dt>Subject reference</dt><dd>{detail.data.subjectId}</dd></div><div><dt>Worker</dt><dd>{detail.data.workerId ?? "Not running"}</dd></div><div><dt>Last error</dt><dd>{detail.data.lastError ? label(detail.data.lastError) : "None"}</dd></div></dl>
      <h3>Attempt history</h3>{detail.data.attemptHistory.length === 0 ? <p>No attempts recorded.</p> : <div className="portal-table-wrap"><table className="portal-table"><caption className="sr-only">Job attempt history</caption><thead><tr><th>Attempt</th><th>Worker</th><th>Started</th><th>Duration</th><th>Outcome</th><th>Error</th></tr></thead><tbody>{detail.data.attemptHistory.map((row) => <tr key={row.id}><th>{row.attempt}</th><td>{row.workerId}</td><td>{dateTime.format(new Date(row.startedAt))}</td><td>{row.durationMs === null ? "—" : `${row.durationMs} ms`}</td><td>{row.outcome ?? "Running"}</td><td>{row.errorCode ? label(row.errorCode) : "—"}</td></tr>)}</tbody></table></div>}
    </>}</section>}
    <section className="portal-card"><h2>Recurring schedules</h2>{schedules.isPending ? <p role="status">Loading schedules…</p> : scheduleRows.length === 0 ? <p>No recurring schedules are configured.</p> : <div className="portal-table-wrap"><table className="portal-table"><caption className="sr-only">Recurring schedules</caption><thead><tr><th>Schedule</th><th>Timezone</th><th>Next run</th><th>Last result</th><th>Enabled</th></tr></thead><tbody>{scheduleRows.map((row) => <tr key={row.id}><th>{label(row.key)}<small className="portal-muted">{row.cron}</small></th><td>{row.timezone}</td><td>{dateTime.format(new Date(row.nextRunAt))}</td><td>{row.lastOutcome ? label(row.lastOutcome) : "Not run"}{row.lastError && ` · ${label(row.lastError)}`}</td><td>{canSchedules ? <button className="shipping-button secondary" disabled={toggle.isPending} onClick={() => toggle.mutate({ id: row.id, enabled: !row.enabled })}>{row.enabled ? "Pause" : "Resume"}</button> : row.enabled ? "Enabled" : "Paused"}</td></tr>)}</tbody></table></div>}
    </section>
  </div>;
}
