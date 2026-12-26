import { useInfiniteQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { Navigate } from "react-router";
import { onboardingApi, type ApplicationSnapshot, type BusinessType } from "@/services/onboarding-api";
import { ApiError } from "@/services/api-client";
import { isUnauthorized } from "../portal/guards";
import { PortalFailure } from "../portal/PortalShell";

export const states = {
  REGISTERED: "Application incomplete", EMAIL_VERIFICATION: "Email verification", PENDING_APPROVAL: "Pending review",
  INFORMATION_REQUESTED: "Information requested", REJECTED: "Rejected", ADMIN_APPROVED: "Approved",
  PLAN_ASSIGNED: "Plan assigned", SERVICES_ASSIGNED: "Services assigned", PAYMENT_PENDING: "Payment pending", ACTIVE: "Active",
};
export const businessTypeNames: Record<BusinessType, string> = {
  SOLE_PROPRIETOR: "Sole proprietor", PARTNERSHIP: "Partnership", LLP: "Limited liability partnership",
  COMPANY: "Company", OTHER: "Other",
};
export function date(value: string) {
  return new Date(value).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
}
export function Card({ title, children }: { title: string; children: ReactNode }) {
  return <section className="portal-card onboarding-card"><h2>{title}</h2>{children}</section>;
}
export function Loading({ text }: { text: string }) { return <p role="status">{text}</p>; }
export function Failure({ failure, retry }: { failure: Error; retry?: () => void }) {
  return isUnauthorized(failure) ? <Navigate to="/login" replace /> : <PortalFailure error={failure} retry={retry} />;
}
export function More({ hasNextPage, fetching, load }: { hasNextPage: boolean; fetching: boolean; load: () => void }) {
  return hasNextPage && <button className="shipping-button secondary" type="button" disabled={fetching} onClick={load}>
    {fetching ? "Loading…" : "Load more"}
  </button>;
}
export function History({ id, admin = false }: { id: string; admin?: boolean }) {
  const history = useInfiniteQuery({
    queryKey: [admin ? "platform" : "businesses", "onboarding", id, "history"], gcTime: 0,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) => onboardingApi.history(id, signal, pageParam, admin),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    retry: (failureCount, error) => failureCount < 2 && error instanceof ApiError && error.details.status >= 500,
    retryDelay: (attempt) => attempt * 500,
  });
  if (history.error) return <Failure failure={history.error} retry={() => { void history.refetch(); }} />;
  const events = history.data?.pages.flatMap((page) => page.items) ?? [];
  return <Card title="Application history">
    {history.isPending ? <Loading text="Loading history…" /> : events.length ? <ol className="onboarding-list">
      {events.map((event) => <li key={event.id}>
        <strong>{event.detail?.to ? states[event.detail.to] : "Application updated"}</strong>
        {admin && <span>{event.action.replace(/^ONBOARDING_/, "").replaceAll("_", " ").toLowerCase()}</span>}
        {event.detail?.from && event.detail.from !== event.detail.to && <span>From {states[event.detail.from].toLowerCase()}</span>}
        {event.detail?.planName && <span>{event.detail.planName}</span>}
        <time dateTime={event.createdAt}>{date(event.createdAt)}</time>
        {admin && <span>{event.actor?.name ?? "Unavailable actor"}
          {event.actorRole === "SUPER_ADMIN" && " · Super administrator"}{event.actorRole === "SUPPORT_ADMIN" && " · Support administrator"}
          {" · Request "}{event.requestId}</span>}
      </li>)}
    </ol> : <p>No application activity yet.</p>}
    <More hasNextPage={history.hasNextPage} fetching={history.isFetchingNextPage} load={() => { void history.fetchNextPage(); }} />
  </Card>;
}

export function SubmissionDetails({ submission }: { submission: ApplicationSnapshot }) {
  return <dl className="onboarding-facts">
    <div><dt>Legal business name</dt><dd>{submission.legalName}</dd></div>
    <div><dt>Contact person</dt><dd>{submission.contactName}</dd></div>
    <div><dt>Email</dt><dd>{submission.email}</dd></div>
    <div><dt>Phone</dt><dd>{submission.phone}</dd></div>
    <div><dt>Business type</dt><dd>{businessTypeNames[submission.businessType]}</dd></div>
    <div><dt>Address</dt><dd>{submission.address}</dd></div>
    <div><dt>GSTIN</dt><dd>{submission.gstin ?? "None provided"}</dd></div>
    <div><dt>Estimated shipments per month</dt><dd>{submission.monthlyVolume.toLocaleString("en-IN")}</dd></div>
    <div><dt>Requested plan</dt><dd>{submission.requestedPlan?.name ?? "None selected"}</dd></div>
    <div><dt>Email verified</dt><dd>{date(submission.emailVerifiedAt)}</dd></div>
    {submission.response && <div><dt>Owner response</dt><dd>{submission.response}</dd></div>}
    {submission.reviewNote && <div><dt>Reviewer message</dt><dd>{submission.reviewNote}</dd></div>}
  </dl>;
}
