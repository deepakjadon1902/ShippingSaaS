import { useCallback, useEffect, useRef } from "react";
import { Link, useNavigate } from "react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { tenantApi, type TenantContext } from "@/services/tenant-api";
import type { AccountIdentity } from "@/services/auth-api";
import { activeQuery, businessQuery, detailQuery } from "../business/shared";
import { useActiveBusiness, useBusinessList } from "../business/queries";
import { AuthField, AuthLayout, errorMessage, Notice, Submit, textLink, useAuthForm } from "../auth/forms";
import { PortalFailure } from "../portal/PortalShell";
import { RequireAccount, isUnauthorized } from "../portal/guards";

function nextPath(context: TenantContext) {
  // Businesses created before the onboarding workflow have no application or
  // subscription record; the backend intentionally preserves their access.
  if (context.tenant.status === "ACTIVE" && context.paidAccess && context.subscriptionState === null &&
      context.tenant.verificationStatus === "PENDING_VERIFICATION") return "/app";
  if (context.tenant.verificationStatus !== "VERIFIED") return "/app/onboarding";
  const usableSubscription = context.subscriptionState === null || ["ACTIVE", "PAST_DUE", "GRACE_PERIOD"].includes(context.subscriptionState ?? "");
  return context.paidAccess && usableSubscription ? "/app" : "/app/billing";
}

function SetupBusiness({ account, onCreate, busy, error }: {
  account: AccountIdentity; onCreate: (name: string) => void; busy: boolean; error: unknown;
}) {
  const form = useAuthForm({ name: account.businessName ?? "" });
  return <AuthLayout title="Set up your business" help="Create your workspace first. Next you will complete your business profile, upload documents, and submit it for verification."
    footer={<>Need help? <Link className={textLink} to="/status">View service status</Link></>}>
    <form className="space-y-4" onSubmit={form.submit(async ({ name }) => { onCreate(name.trim()); })}>
      {!account.emailVerified && <Notice error>Verify your email address before creating a business. <Link className={textLink} to="/verify-email">Verify email</Link></Notice>}
      <AuthField label="Business display name" autoComplete="organization" minLength={2} maxLength={160} required
        error={form.formState.errors.name?.message} field={form.register("name")} />
      <p className="text-sm text-slate-300">Signed in as {account.email}. Your complete legal name, address, entity type, GSTIN, and documents are collected in the next step.</p>
      {Boolean(error) && <Notice error>{error instanceof Error ? error.message : "The business could not be created."}</Notice>}
      {account.emailVerified && <Submit busy={busy}>{busy ? "Creating workspace" : "Continue to business profile"}</Submit>}
    </form>
  </AuthLayout>;
}

function OnboardingContinuation({ account }: { account: AccountIdentity }) {
  const navigate = useNavigate();
  const client = useQueryClient();
  const list = useBusinessList();
  const active = useActiveBusiness();
  const autoCreate = useRef(false);
  const tenants = list.data?.pages.flatMap((page) => page.items) ?? [];
  const onlyTenantId = tenants.length === 1 ? tenants[0]?.tenant.id : undefined;

  const selected = useCallback((context: TenantContext) => {
    client.setQueryData(activeQuery, context);
    client.setQueryData(detailQuery(context.tenant.id), context);
    void client.invalidateQueries({ queryKey: businessQuery });
    void navigate(nextPath(context), { replace: true });
  }, [client, navigate]);
  const select = useMutation({ mutationFn: tenantApi.select, onSuccess: selected });
  const selectTenant = select.mutate;
  const create = useMutation({
    mutationFn: async (name: string) => {
      const tenant = await tenantApi.create({ name, contactEmail: account.email, contactPhone: account.phone });
      return tenantApi.select(tenant.id);
    }, onSuccess: selected,
  });

  useEffect(() => {
    if (active.data) {
      selected(active.data);
      return;
    }
    if (list.isPending || active.isPending || !onlyTenantId || select.isPending || select.isSuccess || select.isError) return;
    selectTenant(onlyTenantId);
  }, [active.data, active.isPending, list.isPending, onlyTenantId, select.isError, select.isPending, select.isSuccess, selectTenant, selected]);

  useEffect(() => {
    if (autoCreate.current || list.isPending || active.isPending || tenants.length > 0 || !account.emailVerified || !account.businessName?.trim()) return;
    autoCreate.current = true;
    create.mutate(account.businessName.trim());
  }, [account.businessName, account.emailVerified, active.isPending, create, list.isPending, tenants.length]);

  if (isUnauthorized(list.error) || isUnauthorized(active.error)) return <AuthLayout title="Sign in required"><Notice error>Your session has ended. <Link className={textLink} to="/login">Sign in again</Link></Notice></AuthLayout>;
  if (list.error) return <PortalFailure error={list.error instanceof Error ? list.error : new Error("Businesses could not be loaded.")} retry={() => { void list.refetch(); }} />;
  if (active.error) return <PortalFailure error={active.error instanceof Error ? active.error : new Error("The active business could not be loaded.")} retry={() => { void active.refetch(); }} />;
  if (select.error) return <AuthLayout title="Business selection failed"><Notice error>{errorMessage(select.error)}</Notice><Link className={textLink} to="/businesses">Choose a business again</Link></AuthLayout>;
  if (list.isPending || active.isPending || create.isPending || select.isPending) return <AuthLayout title="Preparing your workspace"><Notice>Checking your onboarding status…</Notice></AuthLayout>;
  if (active.data) return <AuthLayout title="Continuing setup"><Notice>Opening the next onboarding step…</Notice></AuthLayout>;
  if (tenants.length > 1) return <AuthLayout title="Choose a business" help="Select the business you want to continue with."><Notice><Link className={textLink} to="/businesses">Open your businesses</Link></Notice></AuthLayout>;
  if (!account.emailVerified) return <AuthLayout title="Verify your email"><Notice error>Verify your email before setting up a business. <Link className={textLink} to="/verify-email">Verify email</Link></Notice></AuthLayout>;
  return <SetupBusiness account={account} onCreate={(name) => create.mutate(name)} busy={create.isPending} error={create.error} />;
}

export function OnboardingStart() {
  return <RequireAccount>{(account) => <OnboardingContinuation account={account} />}</RequireAccount>;
}
