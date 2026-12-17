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
    getNextPageParam: (page) => page.nextCursor ?? undefined, gcTime: 0,
  });
  const rows = list.data?.pages.flatMap((page) => page.items) ?? [];
  if (isUnauthorized(list.error)) return <Navigate to="/login" replace />;
  if (list.error) return <PortalFailure error={list.error} retry={() => { void list.refetch(); }} />;
  return <div className="onboarding-space">
    <form className="portal-card onboarding-filter" onSubmit={(event) => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      setFilters({ q: String(data.get("q")).trim(), status: String(data.get("status")) });
    }}>
      <label>Search businesses<input name="q" type="search" maxLength={120} /></label>
      <label>Business status<select name="status"><option value="">All statuses</option>
        {Object.entries(statusNames).map(([status, name]) => <option key={status} value={status}>{name}</option>)}
      </select></label>
      <button className="shipping-button">Apply filters</button>
    </form>
    <section className="portal-card">
    {list.isPending ? <p role="status">Loading businesses…</p> : rows.length === 0 ? <p>No businesses match these filters.</p> : <div className="portal-table-wrap">
      <table className="portal-table"><caption className="sr-only">Registered businesses</caption>
        <thead><tr><th scope="col">Business</th><th scope="col">Status</th><th scope="col">Created</th></tr></thead>
        <tbody>{rows.map((row) => <tr key={row.id}><th scope="row">{canReview ?
          <Link className="onboarding-link" to={`/admin/approvals/${row.id}`}>{row.name}</Link> : row.name}</th>
          <td><span className="shipping-tag">{statusNames[row.status]}</span></td><td>{dateFormat.format(new Date(row.createdAt))}</td>
        </tr>)}</tbody>
      </table>
    </div>}
    {list.hasNextPage && <button className="shipping-button secondary" disabled={list.isFetchingNextPage}
      onClick={() => { void list.fetchNextPage(); }}>Load more businesses</button>}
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
  if (isUnauthorized(audit.error)) return <Navigate to="/login" replace />;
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
    <p>Open the business directory for current registration records. Operational metrics will appear as shipping and billing features are enabled.</p>
    <Link className="shipping-button" to="/admin/businesses">View businesses</Link>
  </PortalMessage>;
  return <PortalMessage title="This area is being prepared"><p>{page.empty}</p></PortalMessage>;
}

function PlatformWorkspace({ account, page }: { account: AccountIdentity; page: PortalPage }) {
  const access = useQuery({
    queryKey: ["platform", "access"], queryFn: ({ signal }) => platformApi.access(signal),
    gcTime: 0, refetchOnMount: "always", refetchOnWindowFocus: "always",
  });
  if (isUnauthorized(access.error)) return <Navigate to="/login" replace />;
  if (access.error) {
    const denied = access.error instanceof ApiError && access.error.details.status === 403;
    return <main className="portal-gate light-ui">
      {denied ? <AccessDenied back="/app" /> : <PortalFailure error={access.error} retry={() => { void access.refetch(); }} />}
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
  return <RequireAccount>{(account) => <PlatformWorkspace account={account} page={page} />}</RequireAccount>;
}
