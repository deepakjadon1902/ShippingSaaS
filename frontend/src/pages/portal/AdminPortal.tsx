import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Link, Navigate } from "react-router";
import { useState } from "react";
import type { AccountIdentity } from "@/services/auth-api";
import { ApiError } from "@/services/api-client";
import { platformApi } from "@/services/platform-api";
import { statusNames } from "../business/shared";
import { AccessDenied, isUnauthorized, RequireAccount } from "./guards";
import { adminPages, type PortalPage } from "./navigation";
import { PortalFailure, PortalMessage, PortalShell } from "./PortalShell";
import { AdminApplication, ApplicationQueue } from "../onboarding/AdminApplications";
import { PlanCatalog, ProviderCatalog } from "../onboarding/Catalog";
import { AdminPayments, AdminSubscription, SubscriptionDirectory } from "../billing/AdminBilling";
import { CredentialDirectory, IntegrationCatalog, ShipmentMonitoring } from "../shipments/AdminShipments";
import { TrackingMonitoring } from "../shipments/Tracking";
import { LabelMonitoring } from "../shipments/Labels";
import { AdminFinancial } from "../financial/AdminFinancial";
import { AdminCommunications } from "../notifications/AdminCommunications";
import { PlatformAccess } from "./PlatformAccess";
import { AdminSupport } from "../support/AdminSupport";
import { PlatformSettings } from "../settings/PlatformSettings";
import { OperationsWorkspace } from "../automation/OperationsWorkspace";

const dateFormat = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium" });

function Directory({ canReview }: { canReview: boolean }) {
  const [filters, setFilters] = useState({ q: "", status: "" });
  const list = useInfiniteQuery({
    queryKey: ["platform", "businesses", filters], initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) => platformApi.businesses(signal, pageParam, filters),
    getNextPageParam: (page) => page.nextCursor ?? undefined, gcTime: 0, refetchOnMount: "always", refetchOnWindowFocus: "always",
  });
  const pendingList = useInfiniteQuery({
    queryKey: ["platform", "pending-registrations", filters.q], initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) => platformApi.pendingRegistrations(signal, pageParam, filters.q),
    getNextPageParam: (page) => page.nextCursor ?? undefined, gcTime: 0, refetchOnMount: "always", refetchOnWindowFocus: "always",
  });
  const rows = list.data?.pages.flatMap((page) => page.items) ?? [];
  const pendingRows = pendingList.data?.pages.flatMap((page) => page.items) ?? [];
  const [newSince] = useState(() => Date.now() - 7 * 24 * 60 * 60 * 1000);
  if (isUnauthorized(list.error) || isUnauthorized(pendingList.error)) return <Navigate to="/admin/login" replace />;
  if (list.error) return <PortalFailure error={list.error} retry={() => { void list.refetch(); }} />;
  if (pendingList.error) return <PortalFailure error={pendingList.error} retry={() => { void pendingList.refetch(); }} />;
  return <div className="onboarding-space">
    <section className="portal-card portal-card-heading">
      <div><h1>Tenant management</h1><p>Review every registered tenant, verification state, subscription, and business access from one place.</p></div>
      <div className="onboarding-controls"><button type="button" className="shipping-button secondary" disabled={list.isFetching || pendingList.isFetching}
        onClick={() => { void list.refetch(); void pendingList.refetch(); }}>{list.isFetching || pendingList.isFetching ? "Refreshing…" : "Refresh tenants"}</button>
        {canReview && <Link className="shipping-button" to="/admin/approvals">Open verification queue</Link>}</div>
    </section>
    <form className="portal-card onboarding-filter" onSubmit={(event) => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      setFilters({ q: String(data.get("q")).trim(), status: String(data.get("status")) });
    }}>
      <label>Search tenants<input name="q" type="search" maxLength={120} placeholder="Company, owner, or email" /></label>
      <label>Tenant status<select name="status"><option value="">All statuses</option>
        {Object.entries(statusNames).map(([status, name]) => <option key={status} value={status}>{name}</option>)}
      </select></label>
      <button className="shipping-button">Apply filters</button>
    </form>
    <section className="portal-card">
      <div className="portal-card-heading"><div><h2>Incomplete registrations</h2><p>Accounts that have signed up but have not created a business workspace yet. They cannot be verified until business details and documents are submitted.</p></div></div>
      {pendingList.isPending ? <p role="status">Checking incomplete registrations…</p> : pendingRows.length === 0 ? <p>No incomplete registrations found.</p> : <div className="portal-table-wrap">
        <table className="portal-table"><caption className="sr-only">Incomplete tenant registrations</caption>
          <thead><tr><th scope="col">Account</th><th scope="col">Business name</th><th scope="col">Registration</th><th scope="col">Email</th><th scope="col">Started</th><th scope="col">Next step</th></tr></thead>
          <tbody>{pendingRows.map((row) => <tr key={row.id}>
            <th scope="row">{row.name}<br /><small>{row.email}</small></th>
            <td>{row.businessName || "Not provided"}</td>
            <td>{row.registrationMethod === "GOOGLE" ? "Google" : "Manual"}</td>
            <td><span className="shipping-tag">{row.state === "EMAIL_UNVERIFIED" ? "EMAIL NOT VERIFIED" : "VERIFIED"}</span></td>
            <td>{dateFormat.format(new Date(row.createdAt))}</td>
            <td>{row.state === "EMAIL_UNVERIFIED" ? "Verify email" : "Create business workspace"}</td>
          </tr>)}</tbody>
        </table>
      </div>}
      {pendingList.hasNextPage && <button className="shipping-button secondary" disabled={pendingList.isFetchingNextPage}
        onClick={() => { void pendingList.fetchNextPage(); }}>{pendingList.isFetchingNextPage ? "Loading…" : "Load more registrations"}</button>}
    </section>
    <section className="portal-card">
    <div className="portal-card-heading"><div><h2>All tenants</h2><p>{rows.length} tenant{rows.length === 1 ? "" : "s"} loaded in this view. Use Load more to continue through older registrations.</p></div></div>
    {list.isPending ? <p role="status">Loading tenants…</p> : rows.length === 0 ? <p>No tenants match these filters.</p> : <div className="portal-table-wrap">
      <table className="portal-table"><caption className="sr-only">Registered tenants</caption>
        <thead><tr><th scope="col">Tenant</th><th scope="col">Owner</th><th scope="col">Registration</th><th scope="col">Verification</th><th scope="col">Subscription</th><th scope="col">Created</th><th scope="col">Action</th></tr></thead>
        <tbody>{rows.map((row) => { const isNew = new Date(row.createdAt).getTime() >= newSince; return <tr key={row.id}>
          <th scope="row">{canReview ? <Link className="onboarding-link" to={`/admin/approvals/${row.id}`}>{row.name}</Link> : row.name}</th>
          <td>{row.owner ? <>{row.owner.name}<br /><small>{row.owner.email}</small></> : "Unavailable"}</td>
          <td>{row.registrationMethod === "GOOGLE" ? "Google" : "Manual"}{isNew && <><br /><span className="shipping-tag">NEW</span></>}</td>
          <td><span className="shipping-tag">{row.verificationStatus.replaceAll("_", " ")}</span><br /><small>{statusNames[row.status]}</small></td>
          <td>{row.subscriptionStatus?.replaceAll("_", " ") ?? "Not started"}</td>
          <td>{dateFormat.format(new Date(row.createdAt))}</td>
          <td>{canReview ? <Link className="onboarding-link" to={`/admin/approvals/${row.id}`}>Review</Link> : "Read only"}</td>
        </tr>; })}</tbody>
      </table>
    </div>}
    {list.hasNextPage && <button className="shipping-button secondary" disabled={list.isFetchingNextPage}
      onClick={() => { void list.fetchNextPage(); }}>{list.isFetchingNextPage ? "Loading…" : "Load more tenants"}</button>}
    </section>
  </div>;
}

function Audit() {
  const audit = useInfiniteQuery({
    queryKey: ["platform", "audit"], initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) => platformApi.audit(signal, pageParam),
    getNextPageParam: (page) => page.nextCursor ?? undefined, gcTime: 0,
  });
  const rows = audit.data?.pages.flatMap((page) => page.items) ?? [];
  if (isUnauthorized(audit.error)) return <Navigate to="/admin/login" replace />;
  if (audit.error) return <PortalFailure error={audit.error} retry={() => { void audit.refetch(); }} />;
  if (audit.isPending) return <p role="status">Loading audit logs…</p>;
  return <section className="portal-card">
    {rows.length === 0 ? <p>No platform audit events have been recorded.</p> : <div className="portal-table-wrap">
      <table className="portal-table"><caption className="sr-only">Platform audit events</caption>
        <thead><tr><th scope="col">Event</th><th scope="col">Business ID</th><th scope="col">Date</th></tr></thead>
        <tbody>{rows.map((row) => <tr key={row.id}><th scope="row">{row.action.toLowerCase().replaceAll("_", " ")}</th>
          <td>{row.tenantId ?? "—"}</td><td>{dateFormat.format(new Date(row.createdAt))}</td></tr>)}</tbody>
      </table>
    </div>}
    {audit.hasNextPage && <button className="shipping-button secondary" disabled={audit.isFetchingNextPage}
      onClick={() => { void audit.fetchNextPage(); }}>Load more events</button>}
  </section>;
}

function PlatformPanel({ page, permissions }: { page: PortalPage; permissions: string[] }) {
  if (page.path === "businesses") return <Directory canReview={permissions.includes("platform.clients.manage")} />;
  if (page.path === "access") return <PlatformAccess canManage={permissions.includes("platform.roles.manage")} />;
  if (page.path === "approvals") return <ApplicationQueue />;
  if (page.path === "assignments") return <ApplicationQueue assignments />;
  if (page.path === "approvals/:tenantId") return <AdminApplication assignments={false} />;
  if (page.path === "assignments/:tenantId") return <AdminApplication assignments />;
  if (page.path === "plans") return <PlanCatalog />;
  if (page.path === "couriers") return <div className="onboarding-space"><IntegrationCatalog /><ProviderCatalog /></div>;
  if (page.path === "couriers/credentials/:tenantId") return <CredentialDirectory />;
  if (page.path === "shipments") return <ShipmentMonitoring />;
  if (page.path === "tracking") return <TrackingMonitoring />;
  if (page.path === "labels") return <LabelMonitoring />;
  if (page.path === "subscriptions") return <SubscriptionDirectory />;
  if (page.path === "subscriptions/:tenantId") return <AdminSubscription />;
  if (page.path === "payments") return <AdminPayments />;
  if (page.path === "financial") return <AdminFinancial />;
  if (page.path === "communications") return <AdminCommunications />;
  if (page.path === "support") return <AdminSupport canManage={permissions.includes("platform.support.manage")} />;
  if (page.path === "settings") return <PlatformSettings />;
  if (page.path === "jobs") return <OperationsWorkspace permissions={permissions} />;
  if (page.path === "audit") return <Audit />;
  if (!page.path) return <PortalMessage title="Platform activity">
    <p>Open tenant management for current registration records, verification, documents, subscriptions, and access operations.</p>
    <Link className="shipping-button" to="/admin/businesses">View tenants</Link>
  </PortalMessage>;
  return <PortalMessage title="This area is being prepared"><p>{page.empty}</p></PortalMessage>;
}

function PlatformWorkspace({ account, page }: { account: AccountIdentity; page: PortalPage }) {
  const access = useQuery({
    queryKey: ["platform", "access"], queryFn: ({ signal }) => platformApi.access(signal),
    gcTime: 0, refetchOnMount: "always", refetchOnWindowFocus: "always",
  });
  if (isUnauthorized(access.error)) return <Navigate to="/admin/login" replace />;
  if (access.error) {
    const denied = access.error instanceof ApiError && access.error.details.status === 403;
    if (denied) return <Navigate to="/admin/login?error=admin_required" replace />;
    return <main className="portal-gate light-ui">
      <PortalFailure error={access.error} retry={() => { void access.refetch(); }} />
    </main>;
  }
  if (access.isPending || (access.isFetching && !access.isFetchedAfterMount)) return <main className="portal-gate light-ui">
    <p role="status">Checking platform access…</p>
  </main>;
  const { role, permissions } = access.data;
  const allowed = (item: PortalPage) => !item.permission || permissions.includes(item.permission);
  return <PortalShell admin account={account} identity={role === "SUPER_ADMIN" ? "Super administrator" : "Support administrator"}
    pages={adminPages.filter(allowed)} selected={page.label} controls={<span className="platform-indicator">Platform administration</span>}>
    {allowed(page) ? <PlatformPanel page={page} permissions={permissions} /> : <AccessDenied back="/admin" />}
  </PortalShell>;
}

export function AdminPortal({ page }: { page: PortalPage }) {
  return <RequireAccount loginPath="/admin/login">{(account) => <PlatformWorkspace account={account} page={page} />}</RequireAccount>;
}
