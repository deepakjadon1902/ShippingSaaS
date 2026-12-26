import { Building2, ClipboardList } from "lucide-react";
import { lazy, Suspense } from "react";
import { Link, useParams } from "react-router";
import { useActiveBusiness, useBusinessList, useSwitchBusiness } from "../business/queries";
import { MerchantSettings } from "../settings/MerchantSettings";
import { Invitations, Team } from "../business/Team";
import { roleNames, statusNames } from "../business/shared";
import type { AccountIdentity } from "@/services/auth-api";
import type { TenantContext } from "@/services/tenant-api";
import { PortalFailure, PortalMessage, PortalShell } from "./PortalShell";
import { AccessDenied, isUnauthorized, RequireAccount } from "./guards";
import { Navigate } from "react-router";
import { clientPages, type PortalPage } from "./navigation";
import { OwnerOnboarding } from "../onboarding/OwnerOnboarding";
import { OwnerBilling } from "../billing/OwnerBilling";
import { OrderDirectory, OrderScreen } from "../orders/Orders";
import { ImportDirectory, ImportPreview } from "../orders/Imports";
import { BookShipment, OperationDetail, ReadyToShip } from "../shipments/ShipmentBooking";
import { ShipmentActivity, ShipmentDetail, ShipmentList } from "../shipments/Shipments";
import { TrackingDetail, TrackingList } from "../shipments/Tracking";
import { LabelsWorkspace } from "../shipments/Labels";
import { FinancialWorkspace } from "../financial/FinancialWorkspace";
import { NotificationBell } from "./NotificationBell";
import { SupportDetail, SupportWorkspace } from "../support/SupportWorkspace";

const OperationalDashboard = lazy(async () => ({ default: (await import("../dashboard/OperationalDashboard")).OperationalDashboard }));
const ReportsWorkspace = lazy(async () => ({ default: (await import("../dashboard/ReportsWorkspace")).ReportsWorkspace }));

function PersonProfile({ account }: { account: AccountIdentity }) {
  return <PortalMessage title="Account details">
    <dl className="portal-details">
      <div><dt>Name</dt><dd>{account.name}</dd></div><div><dt>Email</dt><dd>{account.email}</dd></div>
      <div><dt>Email verification</dt><dd>{account.emailVerified ? "Verified" : "Pending"}</dd></div>
    </dl>
    <Link className="shipping-button secondary" to="/account">Manage your account</Link>
  </PortalMessage>;
}

function Overview({ context }: { context: TenantContext }) {
  if (context.permissions.includes("reports.read")) return <Suspense fallback={<p role="status">Loading dashboard…</p>}>
    <OperationalDashboard context={context} />
  </Suspense>;
  return <div className="portal-overview">
    <section className="portal-highlight">
      <Building2 aria-hidden size={22} />
      <h2>{context.tenant.name}</h2>
      <p>{statusNames[context.tenant.status]} · {roleNames[context.role]}</p>
      <Link className="shipping-button secondary"
        to={context.permissions.includes("tenant.onboarding.read") ? "/app/onboarding" : "/app/team"}>
        {context.permissions.includes("tenant.onboarding.read") ? "View onboarding" : "View your team"}
      </Link>
    </section>
    <PortalMessage title="Shipping activity">
      <p>{context.tenant.status === "PENDING" ? "Your business is pending activation. You can set up your profile and team." :
        "Operational analytics are unavailable for this business’s current access."}</p>
    </PortalMessage>
  </div>;
}

function WorkspacePage({ page, account, context }: { page: PortalPage; account: AccountIdentity; context: TenantContext | null }) {
  const params = useParams();
  if (page.path === "profile") return <PersonProfile account={account} />;
  if (!context) return <PortalMessage title="Choose an active business">
    <p>Select an available business from the switcher, or open your business list to create a workspace.</p>
    <Link className="shipping-button" to="/businesses">Your businesses</Link>
  </PortalMessage>;
  if (page.permission && !context.permissions.includes(page.permission)) {
    const operational = ["orders.read", "shipments.read", "shipments.create", "tracking.read", "labels.read", "reports.read", "financial.read", "orders.create"].includes(page.permission);
    if (operational && context.tenant.verificationStatus !== "VERIFIED") return <PortalMessage title="Business verification pending">
      <p>Your business must be verified before shipping operations become available.</p>
      <Link className="shipping-button" to="/app/onboarding">Review verification</Link>
    </PortalMessage>;
    if (operational && context.subscriptionState !== "ACTIVE" && context.subscriptionState !== "PAST_DUE" && context.subscriptionState !== "GRACE_PERIOD") {
      return <PortalMessage title="Subscription required">
        <p>Your subscription has expired or has not been activated. Please renew or choose a plan to continue using shipping services.</p>
        <Link className="shipping-button" to="/app/billing">Renew subscription</Link>
      </PortalMessage>;
    }
    return <AccessDenied back="/app" />;
  }
  if (!page.path) return <Overview context={context} />;
  if (page.path === "settings") return <MerchantSettings context={context} />;
  if (page.path === "onboarding") return <OwnerOnboarding id={context.tenant.id} />;
  if (page.path === "billing") return <OwnerBilling id={context.tenant.id} />;
  if (page.path === "financial") return <FinancialWorkspace tenant={context.tenant.id} />;
  if (page.path === "reports") return <Suspense fallback={<p role="status">Loading reports…</p>}><ReportsWorkspace context={context} /></Suspense>;
  if (page.path === "support") return <SupportWorkspace context={context} />;
  if (page.path === "support/:caseId") return <SupportDetail tenantId={context.tenant.id} caseId={params.caseId ?? ""} />;
  if (page.path === "orders") return <OrderDirectory context={context} />;
  if (page.path === "orders/new") return <OrderScreen context={context} mode="new" />;
  if (page.path === "orders/:orderId") return <OrderScreen context={context} mode="view" />;
  if (page.path === "orders/:orderId/edit") return <OrderScreen context={context} mode="edit" />;
  if (page.path === "imports") return <ImportDirectory tenant={context.tenant.id} />;
  if (page.path === "imports/:importId") return <ImportPreview tenant={context.tenant.id} />;
  if (page.path === "shipments") return <ShipmentList tenant={context.tenant.id} />;
  if (page.path === "shipments/:shipmentId") return <ShipmentDetail context={context} />;
  if (page.path === "tracking") return <TrackingList tenant={context.tenant.id} />;
  if (page.path === "tracking/:shipmentId") return <TrackingDetail context={context} />;
  if (page.path === "labels") return <LabelsWorkspace key={context.tenant.id} context={context} />;
  if (page.path === "create-shipment") return <ReadyToShip tenant={context.tenant.id} canBook={context.permissions.includes("shipments.book")} />;
  if (page.path === "create-shipment/:orderId") return <BookShipment tenant={context.tenant.id} />;
  if (page.path === "shipment-activity") return <ShipmentActivity tenant={context.tenant.id} />;
  if (page.path === "shipment-activity/:operationId") return <OperationDetail tenant={context.tenant.id} canReadLabels={context.permissions.includes("labels.read")} />;
  if (page.path === "team") return <div className="tenant-tools portal-overview">
    <Team context={context} />
    {context.permissions.includes("members.invite") && <Invitations context={context} />}
  </div>;
  return <PortalMessage title="This workspace is being prepared">
    <ClipboardList aria-hidden className="portal-empty-icon" /><p>{page.empty}</p>
  </PortalMessage>;
}

function ClientWorkspace({ account, page }: { account: AccountIdentity; page: PortalPage }) {
  const list = useBusinessList();
  const active = useActiveBusiness();
  const switchBusiness = useSwitchBusiness();
  if ([active.error, list.error, switchBusiness.error].some(isUnauthorized)) return <Navigate to="/login" replace />;
  const context = !active.error && active.data ? active.data : null;
  const available = list.data?.pages.flatMap((batch) => batch.items) ?? [];
  const loaded = available.some((option) => option.tenant.id === context?.tenant.id);
  const nav = clientPages.filter((item) => !item.permission || context?.permissions.includes(item.permission));
  const role = context ? roleNames[context.role] : "Client account";
  return <PortalShell account={account} identity={role} pages={nav} selected={page.label} controls={
      <><div className="workspace-switch">
        <label htmlFor="workspace-business"><Building2 size={16} aria-hidden /> Business</label>
        <select id="workspace-business" value={context?.tenant.id ?? ""} disabled={switchBusiness.isPending || list.isPending || !!list.error}
          onChange={(event) => { if (event.target.value) switchBusiness.mutate(event.target.value); }}>
          <option value="" disabled>{list.isPending ? "Loading businesses…" : "Choose a business"}</option>
          {context && !loaded && <option value={context.tenant.id}>{context.tenant.name}</option>}
          {available.map((row) => <option key={row.tenant.id} value={row.tenant.id} disabled={row.tenant.status === "SUSPENDED"}>
            {row.tenant.name}{row.tenant.status === "SUSPENDED" ? " (suspended)" : ""}
          </option>)}
        </select>
        <Link to="/businesses" className="manage-business-link">Manage<span> businesses</span></Link>
      </div>{context && <NotificationBell tenant={context.tenant.id} />}</>
    }>
    {list.error && <PortalFailure error={list.error} retry={() => { void list.refetch(); }} />}
    {switchBusiness.error && <PortalFailure error={switchBusiness.error} />}
    {active.error ? <PortalFailure error={active.error} retry={() => { void active.refetch(); }} />
      : active.isPending || switchBusiness.isPending ? <p role="status">Loading workspace…</p>
      : <WorkspacePage key={context?.tenant.id ?? "no-selection"} page={page} account={account} context={context} />}
  </PortalShell>;
}

export function ClientPortal({ page }: { page: PortalPage }) {
  return <RequireAccount>{(account) => <ClientWorkspace account={account} page={page} />}</RequireAccount>;
}
