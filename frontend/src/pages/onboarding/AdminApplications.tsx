import { useState, type FormEvent } from "react";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "react-router";
import { onboardingApi, onboardingState, type ApplicationDetail, type Plan, type Provider, type Review } from "@/services/onboarding-api";
import { errorMessage } from "../auth/forms";
import { statusNames } from "../business/shared";
import { Card, date, Failure, History, Loading, More, states, SubmissionDetails } from "./common";

export function ApplicationQueue({ assignments = false }: { assignments?: boolean }) {
  const [filters, setFilters] = useState({ q: "", state: "" });
  const list = useInfiniteQuery({
    queryKey: ["platform", "applications", filters], gcTime: 0, initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) => onboardingApi.list(signal, pageParam, filters.q, filters.state),
    getNextPageParam: (page) => page.nextCursor ?? undefined, refetchOnMount: "always", refetchOnWindowFocus: "always",
  });
  const rows = list.data?.pages.flatMap((page) => page.items) ?? [];
  const path = assignments ? "/admin/assignments/" : "/admin/approvals/";
  return <div className="onboarding-space">
    <form className="portal-card onboarding-filter" onSubmit={(event) => {
      event.preventDefault();
      const input = new FormData(event.currentTarget);
      setFilters({ q: String(input.get("query")).trim(), state: String(input.get("state")) });
    }}>
      <label>Search applications<input name="query" type="search" maxLength={120} placeholder="Business, contact, or email" /></label>
      <label>Application status<select name="state">
        <option value="">All statuses</option>
        {onboardingState.options.map((state) => <option key={state} value={state}>{states[state]}</option>)}
      </select></label>
      <button className="shipping-button">Apply filters</button>
    </form>
    {list.error ? <Failure failure={list.error} retry={() => { void list.refetch(); }} />
      : list.isPending ? <Loading text="Loading applications…" /> : <div className="portal-card">
      {rows.length ? <div className="portal-table-wrap"><table className="portal-table">
        <caption className="sr-only">Business applications</caption>
        <thead><tr><th>Business</th><th>Application</th><th>Submitted</th><th>Assigned plan</th></tr></thead>
        <tbody>{rows.map((row) => <tr key={row.tenant.id}>
          <th scope="row"><Link className="onboarding-link" to={path + row.tenant.id}>{row.tenant.name}</Link></th>
          <td><span className="shipping-tag">{row.verificationStatus.replaceAll("_", " ")}</span><br />{states[row.state]}</td>
          <td>{row.submittedAt ? date(row.submittedAt) : "Awaiting submission"}</td>
          <td>{row.planName ?? "Unassigned"}</td>
        </tr>)}</tbody>
      </table></div> : <p>No applications match these filters.</p>}
      <More hasNextPage={list.hasNextPage} fetching={list.isFetchingNextPage} load={() => { void list.fetchNextPage(); }} />
    </div>}
  </div>;
}

function ReviewForm({ id, revision, refresh }: { id: string; revision: number; refresh: () => Promise<void> }) {
  const [decision, setDecision] = useState<Review["decision"]>("APPROVE");
  const review = useMutation({ mutationFn: (input: Review) => onboardingApi.review(id, input), onSuccess: refresh });
  function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    review.mutate(decision === "APPROVE" ? { decision, revision } :
      { decision, revision, reason: String(new FormData(event.currentTarget).get("reason")) });
  }
  return <Card title="Review application">
    <form className="onboarding-form" onSubmit={send}>
      <label>Review decision<select value={decision} onChange={(event) => setDecision(event.target.value as Review["decision"])}>
        <option value="APPROVE">Approve</option><option value="REJECT">Reject</option>
        <option value="REQUEST_INFORMATION">Request additional information</option>
      </select></label>
      {decision !== "APPROVE" && <label>Message to owner<textarea name="reason" required minLength={5} maxLength={600} rows={3} /></label>}
      {review.error && <p role="alert" className="portal-error">{errorMessage(review.error)}</p>}
      <button disabled={review.isPending} className="shipping-button">{review.isPending ? "Saving…" : "Record decision"}</button>
    </form>
  </Card>;
}

function PastSubmissions({ id }: { id: string }) {
  const query = useInfiniteQuery({
    queryKey: ["platform", "application", id, "submissions"], gcTime: 0, initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) => onboardingApi.submissions(id, signal, pageParam),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  if (query.error) return <Failure failure={query.error} />;
  const revisions = query.data?.pages.flatMap((page) => page.items) ?? [];
  return <Card title="Submission versions">
    {query.isPending ? <Loading text="Loading submissions…" /> : revisions.map((row) =>
      <details className="onboarding-version" key={row.revision}>
        <summary>Revision {row.revision} · {date(row.createdAt)}</summary>
        <SubmissionDetails submission={row} />
      </details>)}
    <More hasNextPage={query.hasNextPage} fetching={query.isFetchingNextPage} load={() => { void query.fetchNextPage(); }} />
  </Card>;
}

function PlanAssignment({ id, plans, assigned, refresh }: { id: string; plans: Plan[]; assigned?: string | null; refresh: () => Promise<void> }) {
  const plan = useMutation({ mutationFn: (planId: string) => onboardingApi.assignPlan(id, planId), onSuccess: refresh });
  return <form className="onboarding-form" onSubmit={(event) => {
    event.preventDefault();
    plan.mutate(String(new FormData(event.currentTarget).get("plan")));
  }}>
    <label htmlFor="assignment-plan">Plan</label>
    <select id="assignment-plan" key={assigned} name="plan" defaultValue={assigned ?? ""} required>
      <option value="" disabled>Choose a plan</option>
      {plans.filter((row) => row.enabled).map((row) =>
        <option key={row.id} value={row.id}>{row.name} · up to {row.serviceLimit} services</option>)}
    </select>
    {plan.error && <p role="alert" className="portal-error">{errorMessage(plan.error)}</p>}
    <button className="shipping-button" disabled={plan.isPending}>Assign plan</button>
  </form>;
}

type AssignmentAction = { providerId: string; active?: boolean };
function CourierAssignment({ detail, providers, refresh }: { detail: ApplicationDetail; providers: Provider[]; refresh: () => Promise<void> }) {
  const id = detail.tenant.id;
  const assignment = useMutation({
    mutationFn: ({ providerId, active }: AssignmentAction) => active === undefined ? onboardingApi.assignProvider(id, providerId) :
      onboardingApi.setAssignment(id, providerId, active),
    onSuccess: refresh,
  });
  const enabled = providers.filter((row) => row.enabled && !detail.assignments.some((assigned) => assigned.provider.id === row.id));
  return <div className="onboarding-space">
    <form className="onboarding-form" onSubmit={(event) => {
      event.preventDefault();
      assignment.mutate({ providerId: String(new FormData(event.currentTarget).get("provider")) });
    }}>
      <label htmlFor="assignment-provider">Courier provider</label>
      <select id="assignment-provider" name="provider" defaultValue="" required>
        <option value="" disabled>Choose a provider</option>
        {enabled.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
      </select>
      {!enabled.length && <p>Enable eligible providers in the <Link className="onboarding-link" to="/admin/couriers">courier catalog</Link>.</p>}
      <button className="shipping-button" disabled={assignment.isPending || !enabled.length}>Assign courier</button>
    </form>
    {assignment.error && <p role="alert" className="portal-error">{errorMessage(assignment.error)}</p>}
    {!!detail.assignments.length && <ul className="onboarding-list">
      {detail.assignments.map(({ active, provider }) => <li key={provider.id}>
        <strong>{provider.name}</strong><span>{active ? "Assigned" : "Inactive"}{!provider.enabled && " · provider disabled"}</span>
        <button className="shipping-button secondary" disabled={assignment.isPending || (!active && !provider.enabled)}
          onClick={() => assignment.mutate({ providerId: provider.id, active: !active })}>
          {active ? "Deactivate assignment" : "Reactivate assignment"}
        </button>
      </li>)}
    </ul>}
  </div>;
}

function Configuration({ detail, refresh }: { detail: ApplicationDetail; refresh: () => Promise<void> }) {
  const id = detail.tenant.id;
  const plans = useQuery({ queryKey: ["platform", "plans", "assignable"], queryFn: ({ signal }) => onboardingApi.plans(signal, undefined, "100") });
  const providers = useQuery({ queryKey: ["platform", "providers", "assignable"],
    queryFn: ({ signal }) => onboardingApi.providers(signal, undefined, "100"), enabled: !!detail.application?.assignedPlanId });
  const advance = useMutation({ mutationFn: () => onboardingApi.paymentPending(id), onSuccess: refresh });
  return <div className="onboarding-space">
    <Card title="Plan assignment">
      {plans.error ? <Failure failure={plans.error} retry={() => { void plans.refetch(); }} /> : plans.isPending
        ? <Loading text="Loading plans…" /> : <PlanAssignment id={id} plans={plans.data.items} assigned={detail.application?.assignedPlanId} refresh={refresh} />}
    </Card>
    {detail.application?.assignedPlanId && <Card title="Courier service assignment">
      <p>{detail.assignments.filter((row) => row.active).length} of {detail.application.serviceLimit} plan slots assigned.</p>
      <p>Assignments reserve a provider for onboarding. Operational capability checks are separate.</p>
      {providers.error ? <Failure failure={providers.error} retry={() => { void providers.refetch(); }} /> : providers.isPending
        ? <Loading text="Loading providers…" /> : <CourierAssignment detail={detail} providers={providers.data.items} refresh={refresh} />}
    </Card>}
    {detail.application?.state === "SERVICES_ASSIGNED" && <Card title="Payment handoff">
      <p>Confirm the plan and services. The business stays pending until verified payment is available.</p>
      {advance.error && <p role="alert" className="portal-error">{errorMessage(advance.error)}</p>}
      <button className="shipping-button" disabled={advance.isPending} onClick={() => advance.mutate()}>Mark payment pending</button>
    </Card>}
  </div>;
}

function OperationalStatus({ detail, refresh }: { detail: ApplicationDetail; refresh: () => Promise<void> }) {
  const status = detail.tenant.status;
  const [confirm, setConfirm] = useState(false);
  const action = useMutation({
    mutationFn: () => onboardingApi.tenantStatus(detail.tenant.id, status === "ACTIVE" ? "SUSPENDED" : "ACTIVE"),
    onSuccess: async () => { setConfirm(false); await refresh(); },
  });
  const label = status === "ACTIVE" ? "Suspend business" : "Reactivate business";
  if (status !== "ACTIVE" && status !== "SUSPENDED") return null;
  return <Card title="Business access">
    {action.error && <p role="alert" className="portal-error">{errorMessage(action.error)}</p>}
    {confirm ? <div className="onboarding-controls">
      <button className="shipping-button" disabled={action.isPending} onClick={() => action.mutate()}>Confirm {label.toLowerCase()}</button>
      <button className="shipping-button secondary" onClick={() => setConfirm(false)}>Cancel</button>
    </div> : <button className="shipping-button secondary" onClick={() => setConfirm(true)}>{label}</button>}
  </Card>;
}

export function AdminApplication({ assignments }: { assignments: boolean }) {
  const { tenantId = "" } = useParams();
  const cache = useQueryClient();
  const key = ["platform", "application", tenantId];
  const request = useQuery({
    queryKey: key, queryFn: ({ signal }) => onboardingApi.detail(tenantId, signal), gcTime: 0, refetchOnWindowFocus: true,
  });
  const refresh = async () => { await cache.invalidateQueries({ queryKey: ["platform"] }); };
  if (request.error) return <Failure failure={request.error} retry={() => { void request.refetch(); }} />;
  if (request.isPending) return <Loading text="Loading business application…" />;
  const { application, tenant, assignments: assigned } = request.data;
  const state = application?.state;
  const latest = application?.latest;
  const configurable = tenant.status === "PENDING" && (state === "ADMIN_APPROVED" || state === "PLAN_ASSIGNED" || state === "SERVICES_ASSIGNED");
  return <div className="onboarding-space">
    <Link to={assignments ? "/admin/assignments" : "/admin/approvals"} className="onboarding-link">
      {assignments ? "Back to service assignments" : "Back to applications"}
    </Link>
    <Card title={tenant.name}>
      <dl className="onboarding-facts">
        <div><dt>Verification status</dt><dd><span className="shipping-tag">{tenant.verificationStatus.replaceAll("_", " ")}</span></dd></div>
        <div><dt>Business status</dt><dd>{statusNames[tenant.status]}</dd></div>
        <div><dt>Application status</dt><dd><span className="shipping-tag">{state ? states[state] : "No application on file"}</span></dd></div>
        <div><dt>Last submission</dt><dd>{application?.submittedAt ? date(application.submittedAt) : "Awaiting submission"}</dd></div>
        <div><dt>Assigned plan</dt><dd>{application?.planName ?? "Unassigned"}</dd></div>
        {application && <div><dt>Registered owner</dt><dd>{application.owner.name} · {application.owner.email}</dd></div>}
        <div><dt>Assigned providers</dt><dd>{assigned.filter((row) => row.active).map(({ provider }) => provider.name).join(", ") || "Unassigned"}</dd></div>
      </dl>
    </Card>
    {latest && <Card title="Latest submission"><SubmissionDetails submission={latest} /></Card>}
    <Card title="Legal documents">
      {request.data.documents.length ? <ul className="onboarding-list">{request.data.documents.map((document) => <li key={document.id}>
        <strong>{document.category.replaceAll("_", " ")}</strong><span>{document.originalFilename} Â· {document.mimeType} Â· {(document.byteSize / 1024 / 1024).toFixed(2)} MB</span>
        <a className="onboarding-link" href={onboardingApi.adminDocumentUrl(tenant.id, document.id)}>Secure preview/download</a>
        <time dateTime={document.createdAt}>{date(document.createdAt)}</time>
      </li>)}</ul> : <p>No legal documents have been uploaded.</p>}
    </Card>
    {tenant.status === "PENDING" && state === "PENDING_APPROVAL" && latest && <ReviewForm id={tenant.id} revision={latest.revision} refresh={refresh} />}
    {configurable && <Configuration detail={request.data} refresh={refresh} />}
    {!configurable && assigned.length > 0 && <Card title="Courier assignments">
      <ul className="onboarding-list">{assigned.map(({ active, provider }) => <li key={provider.id}>
        <strong>{provider.name}</strong><span>{active ? "Assigned" : "Inactive"}{provider.enabled ? "" : " · provider disabled"}</span>
      </li>)}</ul>
    </Card>}
    <OperationalStatus detail={request.data} refresh={refresh} />
    <History id={tenant.id} admin />
    {latest && <PastSubmissions id={tenant.id} />}
  </div>;
}
