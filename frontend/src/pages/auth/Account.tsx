import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router";
import { Button } from "@/components/ui/button";
import { ApiError } from "@/services/api-client";
import { authApi } from "@/services/auth-api";
import { clearSessionCache } from "@/services/session-cache";
import { AuthField, AuthLayout, errorMessage, Notice, Submit, textLink, useAuthForm } from "./forms";

function ConnectGoogle() {
  const options = useQuery({ queryKey: ["auth", "capabilities"], queryFn: ({ signal }) => authApi.capabilities(signal) });
  const form = useAuthForm({ password: "" });
  if (!options.data?.googleEnabled) return null;
  return <details className="rounded-lg border border-slate-700 px-4 py-3">
    <summary className="cursor-pointer font-semibold">Connect Google</summary>
    <p className="my-3 text-sm text-slate-300">Confirm your password and choose the Google account with this email address.</p>
    <form className="space-y-3" onSubmit={form.submit(async ({ password }) => {
      const { authorizationUrl } = await authApi.connectGoogle(password);
      window.location.assign(authorizationUrl);
    })}>
      {form.error && <Notice error>{form.error}</Notice>}
      <AuthField label="Current password" type="password" autoComplete="current-password" required field={form.register("password")} />
      <Submit busy={form.formState.isSubmitting}>Continue to Google</Submit>
    </form>
  </details>;
}

export function Account() {
  const client = useQueryClient();
  const navigate = useNavigate();
  const [search] = useSearchParams();
  const profile = useQuery({ queryKey: ["auth", "account"], queryFn: ({ signal }) => authApi.account(signal),
    refetchOnWindowFocus: true, gcTime: 0 });
  const signOut = async () => {
    await clearSessionCache(client);
    await navigate("/login", { replace: true });
  };
  const logout = useMutation({
    mutationFn: authApi.logout,
    onSuccess: signOut,
    onError: (error) => { if (error instanceof ApiError && error.details.status === 401) signOut(); },
  });
  const unauthenticated = profile.error instanceof ApiError && profile.error.details.status === 401;
  useEffect(() => {
    if (unauthenticated) void clearSessionCache(client);
  }, [client, unauthenticated]);
  if (unauthenticated) return <Navigate to="/login" replace />;
  return <AuthLayout title="Your account" help="Manage your sign-in and email verification.">
    {profile.isPending && <Notice>Checking your session…</Notice>}
    {profile.error && <div className="space-y-4">
      <Notice error>{errorMessage(profile.error)}</Notice>
      <Button type="button" variant="outline" onClick={() => { void profile.refetch(); }}>Try again</Button>
    </div>}
    {profile.data && <div className="space-y-5">
      {search.get("error") === "google_failed" && <Notice error>Google could not be connected. You can try again.</Notice>}
      <dl className="grid gap-4 rounded-lg border border-slate-700 bg-slate-900 p-4 text-sm sm:grid-cols-2">
        <div><dt className="text-slate-400">Name</dt><dd className="mt-1 break-words font-medium">{profile.data.name}</dd></div>
        <div><dt className="text-slate-400">Email address</dt><dd className="mt-1 break-words font-medium">{profile.data.email}</dd></div>
        {profile.data.businessName && <div className="sm:col-span-2">
          <dt className="text-slate-400">Registered business name</dt>
          <dd className="mt-1 break-words font-medium">{profile.data.businessName}</dd>
        </div>}
      </dl>
      {profile.data.emailVerified ? <Notice>Your email address is verified.</Notice>
        : <Notice>Verify your email address. <Link className={textLink} to="/verify-email">Request a link</Link></Notice>}
      {profile.data.googleLinked && <p className="text-sm text-slate-300">Google sign-in is connected.</p>}
      <Link className={`block ${textLink}`} to="/businesses">Your businesses</Link>
      <Link className={`block ${textLink}`} to="/app">Open workspace</Link>
      {profile.data.emailVerified && profile.data.passwordConfigured && !profile.data.googleLinked && <ConnectGoogle />}
      {logout.error && <Notice error>{errorMessage(logout.error)}</Notice>}
      <Button type="button" variant="outline" disabled={logout.isPending} onClick={() => logout.mutate()}>
        {logout.isPending ? "Signing out" : "Sign out"}
      </Button>
    </div>}
  </AuthLayout>;
}
