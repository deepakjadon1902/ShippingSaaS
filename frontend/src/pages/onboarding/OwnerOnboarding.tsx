import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router";
import { onboardingApi, businessTypes, type ApplicationDetail, type BusinessType } from "@/services/onboarding-api";
import { useAuthForm } from "../auth/forms";
import { businessTypeNames, Card, Failure, History, Loading, states, SubmissionDetails } from "./common";

function ApplicationForm({ detail, onSave }: { detail: ApplicationDetail; onSave: () => Promise<void> }) {
  const { application, tenant, plans } = detail;
  const last = application?.latest;
  const infoRequired = application?.state === "INFORMATION_REQUESTED";
  const form = useAuthForm({
    legalName: last?.legalName ?? tenant.name, contactName: last?.contactName ?? application?.owner.name ?? "",
    phone: last?.phone ?? application?.owner.phone ?? "", businessType: (last?.businessType ?? "SOLE_PROPRIETOR") as BusinessType,
    address: last?.address ?? "", gstin: last?.gstin ?? "", monthlyVolume: String(last?.monthlyVolume ?? ""),
    requestedPlanId: last?.requestedPlanId ?? "", response: "",
  });
  return <Card title={infoRequired ? "Respond to reviewer" : "Business application"}>
    <form className="onboarding-form" onSubmit={form.submit(async (fields) => {
      await onboardingApi.submit(tenant.id, { ...fields, phone: fields.phone.replace(/[ .()-]/g, ""),
        monthlyVolume: Number(fields.monthlyVolume), gstin: fields.gstin || null,
        requestedPlanId: fields.requestedPlanId || null, response: fields.response || null });
      await onSave();
    })}>
      <div className="onboarding-fields">
        <label>Legal business name<input required maxLength={160} {...form.register("legalName")} /></label>
        <label>Contact person<input required maxLength={100} {...form.register("contactName")} /></label>
        <label>Business phone<input type="tel" required maxLength={22} {...form.register("phone")} /></label>
        <label>Business type<select {...form.register("businessType")}>
          {businessTypes.map((type) => <option key={type} value={type}>{businessTypeNames[type]}</option>)}
        </select></label>
        <label className="onboarding-full">Business address<textarea required minLength={12} maxLength={300} rows={3} {...form.register("address")} /></label>
        <label>GSTIN (optional)<input maxLength={15} {...form.register("gstin")} /></label>
        <label>Estimated shipments per month<input type="number" required min={0} max={10000000} {...form.register("monthlyVolume")} /></label>
        <label className="onboarding-full">Requested plan (optional)<select {...form.register("requestedPlanId")}>
          <option value="">No preference</option>
          {plans.map((plan) => <option key={plan.id} value={plan.id}>{plan.name} · up to {plan.serviceLimit} services</option>)}
        </select></label>
        {infoRequired && <label className="onboarding-full">Response to reviewer<textarea required minLength={5} maxLength={600} rows={3} {...form.register("response")} /></label>}
      </div>
      {form.error && <p className="portal-error" role="alert">{form.error}</p>}
      {Object.entries(form.formState.errors).map(([field, issue]) =>
        <p className="portal-error" key={field}>{issue?.message}</p>)}
      <button className="shipping-button" disabled={form.formState.isSubmitting}>
        {form.formState.isSubmitting ? "Submitting…" : infoRequired ? "Submit response" : "Submit application"}
      </button>
    </form>
  </Card>;
}

export function OwnerOnboarding({ id }: { id: string }) {
  const cache = useQueryClient();
  const key = ["businesses", "onboarding", id];
  const request = useQuery({ queryKey: key, queryFn: ({ signal }) => onboardingApi.owner(id, signal), gcTime: 0, refetchOnWindowFocus: true });
  if (request.error) return <Failure failure={request.error} retry={() => { void request.refetch(); }} />;
  if (request.isPending) return <Loading text="Loading your application…" />;
  const { application, tenant, emailVerified, assignments } = request.data;
  const state = application?.state ?? "REGISTERED";
  const draft = tenant.status === "PENDING" && ["REGISTERED", "EMAIL_VERIFICATION", "REJECTED", "INFORMATION_REQUESTED"].includes(state);
  const next = {
    REGISTERED: "Add your business details and submit them for review.", EMAIL_VERIFICATION: "Verify your email before submitting.",
    PENDING_APPROVAL: "A platform administrator will review your application.", INFORMATION_REQUESTED: "Read the request and resubmit your details with a response.",
    REJECTED: "Read the decision and update your details before resubmitting.", ADMIN_APPROVED: "An administrator will assign a plan and services.",
    PLAN_ASSIGNED: "An administrator will assign courier services.", SERVICES_ASSIGNED: "An administrator will confirm the setup for payment.",
    PAYMENT_PENDING: "Your business remains pending until payment is verified.",
    ACTIVE: "Your business is active.",
  }[state];
  return <div className="onboarding-space">
    <Card title="Onboarding status">
      <dl className="onboarding-facts">
        <div><dt>Application</dt><dd><span className="shipping-tag">
          {!application && tenant.status === "ACTIVE" ? "Active · existing business" : states[state]}
        </span></dd></div>
        <div><dt>Email verification</dt><dd>{emailVerified ? "Verified" : <Link to="/verify-email">Verify email</Link>}</dd></div>
        <div><dt>Assigned plan</dt><dd>{application?.planName ?? "Awaiting assignment"}</dd></div>
        <div><dt>Courier services</dt><dd>{assignments.length ? assignments.map((assignment) =>
          `${assignment.provider.name}${assignment.provider.enabled ? "" : " (disabled)"}`).join(", ") : "Awaiting assignment"}</dd></div>
      </dl>
      {(application || tenant.status === "PENDING") && <p>{next}</p>}
      {state === "PAYMENT_PENDING" && <Link className="onboarding-link" to="/app/billing">Open subscription and billing</Link>}
      {application?.reviewNote && <div className="onboarding-note"><strong>Reviewer message</strong><p>{application.reviewNote}</p></div>}
    </Card>
    {draft && emailVerified && <ApplicationForm key={application?.latest?.revision ?? 0} detail={request.data}
      onSave={() => cache.invalidateQueries({ queryKey: key })} />}
    {application?.latest && !draft && <Card title="Submitted details"><SubmissionDetails submission={application.latest} /></Card>}
    <History id={id} />
  </div>;
}
