import { lazy } from "react";
import { Link, Navigate, Route, Routes } from "react-router";
import { ServiceStatus } from "./pages/ServiceStatus";
import { Account } from "./pages/auth/Account";
import { ForgotPassword, ResetPassword, VerifyEmail } from "./pages/auth/EmailPages";
import { Login } from "./pages/auth/Login";
import { Register } from "./pages/auth/Register";
import { AcceptInvitation } from "./pages/business/AcceptInvitation";
import { Businesses } from "./pages/business/Businesses";
import { BusinessDetails } from "./pages/business/BusinessDetails";
import { OnboardingStart } from "./pages/onboarding/OnboardingStart";
import { adminPages, clientPages } from "./pages/portal/navigation";

const ClientPortal = lazy(async () => ({ default: (await import("./pages/portal/ClientPortal")).ClientPortal }));
const AdminPortal = lazy(async () => ({ default: (await import("./pages/portal/AdminPortal")).AdminPortal }));
const workspaceRoutes: Record<string, readonly string[]> = {
  orders: ["new", ":orderId", ":orderId/edit"], imports: [":importId"],
  shipments: [":shipmentId"], "create-shipment": [":orderId"], "shipment-activity": [":operationId"],
  tracking: [":shipmentId"],
  support: [":caseId"],
};

export default function ApplicationRoutes() {
  return <Routes>
    <Route path="/status" element={<ServiceStatus />} />
    <Route path="/login" element={<Login />} />
    <Route path="/admin/login" element={<Login admin />} />
    <Route path="/register" element={<Register />} />
    <Route path="/verify-email" element={<VerifyEmail />} />
    <Route path="/forgot-password" element={<ForgotPassword />} />
    <Route path="/reset-password" element={<ResetPassword />} />
    <Route path="/account" element={<Account />} />
    <Route path="/onboarding/start" element={<OnboardingStart />} />
    <Route path="/onboarding/register" element={<OnboardingStart />} />
    <Route path="/businesses" element={<Businesses />} />
    <Route path="/businesses/:tenantId" element={<BusinessDetails />} />
    <Route path="/accept-invitation" element={<AcceptInvitation />} />
    {clientPages.map((page) => <Route key={page.path} path={page.path ? `/app/${page.path}` : "/app"} element={<ClientPortal page={page} />} />)}
    {clientPages.flatMap((page) => (workspaceRoutes[page.path] ?? []).map((suffix) => {
        const path = `${page.path}/${suffix}`;
        return <Route key={path} path={`/app/${path}`} element={<ClientPortal page={{ ...page, path }} />} />;
      }))}
    {adminPages.map((page) => <Route key={page.path} path={page.path ? `/admin/${page.path}` : "/admin"} element={<AdminPortal page={page} />} />)}
    <Route path="/admin/tenants" element={<Navigate to="/admin/businesses" replace />} />
    {adminPages.filter((page) => page.path === "couriers").map((page) => <Route key="courier-credentials" path="/admin/couriers/credentials/:tenantId"
      element={<AdminPortal page={{ ...page, path: "couriers/credentials/:tenantId", label: "Courier credential status" }} />} />)}
    {adminPages.filter((page) => ["approvals", "assignments", "subscriptions"].includes(page.path)).map((page) =>
      <Route key={page.path} path={`/admin/${page.path}/:tenantId`}
        element={<AdminPortal page={{ ...page, path: `${page.path}/:tenantId`, label: page.path === "subscriptions" ? "Subscription details" : "Business details" }} />} />)}
    <Route path="*" element={<main className="mx-auto max-w-5xl p-8">
      <h1 className="text-3xl font-semibold">Page not found</h1>
      <Link className="mt-4 inline-block text-teal-300 underline" to="/">Back to the home page</Link>
    </main>} />
  </Routes>;
}
